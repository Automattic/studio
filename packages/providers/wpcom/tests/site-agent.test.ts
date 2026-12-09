import { describe, expect, it, vi } from 'vitest';
import {
	createSseParser,
	isSiteAgentAvailable,
	parseSiteAgentEvent,
	streamSiteAgentTurn,
} from '../site-agent';
import type { SiteAgentEvent } from '../site-agent';

// Recorded from the site agent endpoint, with identifiers replaced.
const PROGRESS =
	'data: {"jsonrpc":"2.0","id":"req-1","result":{"type":"TaskStatusUpdateEvent","taskId":"task-1","status":{"state":"running","message":{"role":"agent","parts":[{"type":"progress","data":{"summary":"Reading the site’s pages"}}]}},"final":false}}';
const INTERIM =
	'data: {"jsonrpc":"2.0","id":"req-1","result":{"type":"TaskStatusUpdateEvent","taskId":"task-1","status":{"state":"running","message":{"role":"agent","parts":[{"type":"text","text":"I’ll update the tagline now."}]}},"final":false}}';
const COMPLETED =
	'data: {"jsonrpc":"2.0","id":"req-1","result":{"type":"TaskStatusUpdateEvent","taskId":"task-1","status":{"state":"completed","message":{"role":"agent","parts":[{"type":"text","text":"Done. The tagline is now **Fresh bread daily**."}]}},"final":true}}';
const FAILED =
	'data: {"jsonrpc":"2.0","id":"req-1","result":{"type":"TaskStatusUpdateEvent","taskId":"task-1","status":{"state":"failed","message":{"role":"agent","parts":[{"type":"text","text":"The sandbox could not start."}]}},"final":true}}';
const RPC_ERROR =
	'data: {"jsonrpc":"2.0","id":"req-1","error":{"code":-32000,"message":"The agent is busy with another request."}}';

function sseResponse( lines: string[], chunkSize = 37 ) {
	const text = lines.map( ( line ) => `${ line }\n\n` ).join( '' );
	const bytes = new TextEncoder().encode( text );
	const body = new ReadableStream< Uint8Array >( {
		start( controller ) {
			for ( let i = 0; i < bytes.length; i += chunkSize ) {
				controller.enqueue( bytes.slice( i, i + chunkSize ) );
			}
			controller.close();
		},
	} );
	return new Response( body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } } );
}

async function collect( fetchImpl: typeof fetch ) {
	const events: SiteAgentEvent[] = [];
	for await ( const event of streamSiteAgentTurn(
		{ token: 'token', blogId: 123, sessionId: 'session-1', text: 'Change the tagline' },
		fetchImpl
	) ) {
		events.push( event );
	}
	return events;
}

describe( 'site agent SSE parsing', () => {
	it( 'reassembles events split across chunks and CRLF line endings', () => {
		const parser = createSseParser();
		const text = `${ PROGRESS }\r\n\r\n${ INTERIM }\n\n`;
		const payloads = [ ...parser.push( text.slice( 0, 50 ) ), ...parser.push( text.slice( 50 ) ) ];
		expect( payloads.map( ( payload ) => parseSiteAgentEvent( JSON.parse( payload ) ) ) ).toEqual( [
			{ type: 'progress', summary: 'Reading the site’s pages' },
			{ type: 'text', text: 'I’ll update the tagline now.' },
		] );
	} );

	it( 'reads terminal failures and JSON-RPC errors as failed turns', () => {
		const parse = ( line: string ) => parseSiteAgentEvent( JSON.parse( line.slice( 6 ) ) );
		expect( parse( FAILED ) ).toEqual( {
			type: 'failed',
			message: 'The sandbox could not start.',
		} );
		expect( parse( RPC_ERROR ) ).toEqual( {
			type: 'failed',
			message: 'The agent is busy with another request.',
		} );
	} );
} );

describe( 'streamSiteAgentTurn', () => {
	it( 'posts one A2A message for the session and streams the turn until it completes', async () => {
		const fetchImpl = vi.fn().mockResolvedValue( sseResponse( [ PROGRESS, INTERIM, COMPLETED ] ) );
		const events = await collect( fetchImpl );

		const [ url, init ] = fetchImpl.mock.calls[ 0 ];
		expect( url ).toBe( 'https://public-api.wordpress.com/wpcom/v2/sites/123/ai/agent/site-agent' );
		expect( init.headers.Authorization ).toBe( 'Bearer token' );
		expect( JSON.parse( init.body ) ).toMatchObject( {
			jsonrpc: '2.0',
			method: 'message/stream',
			params: {
				sessionId: 'session-1',
				message: { role: 'user', parts: [ { type: 'text', text: 'Change the tagline' } ] },
			},
		} );
		expect( events ).toEqual( [
			{ type: 'progress', summary: 'Reading the site’s pages' },
			{ type: 'text', text: 'I’ll update the tagline now.' },
			{ type: 'completed', text: 'Done. The tagline is now **Fresh bread daily**.' },
		] );
	} );

	it( 'shows the server’s message when it refuses the request', async () => {
		const fetchImpl = vi
			.fn()
			.mockResolvedValue(
				new Response(
					JSON.stringify( { code: 'forbidden', message: 'You can’t use the agent on this site.' } ),
					{ status: 403 }
				)
			);
		expect( await collect( fetchImpl ) ).toEqual( [
			{ type: 'failed', message: 'You can’t use the agent on this site.' },
		] );
	} );

	it( 'fails a stream that ends without a terminal event', async () => {
		const fetchImpl = vi.fn().mockResolvedValue( sseResponse( [ PROGRESS ] ) );
		const events = await collect( fetchImpl );
		expect( events.at( -1 )?.type ).toBe( 'failed' );
	} );

	it( 'sends attached images as file parts with a data URI, next to the text', async () => {
		const fetchImpl = vi.fn().mockResolvedValue( sseResponse( [ COMPLETED ] ) );
		const turn = streamSiteAgentTurn(
			{
				token: 'token',
				blogId: 123,
				sessionId: 'session-1',
				text: 'What is in this screenshot?',
				images: [ { name: 'shot.png', mimeType: 'image/png', dataBase64: 'iVBORw0KGgo=' } ],
			},
			fetchImpl
		);
		for await ( const _event of turn ) {
			// Drain the turn.
		}
		expect( JSON.parse( fetchImpl.mock.calls[ 0 ][ 1 ].body ).params.message ).toEqual( {
			role: 'user',
			parts: [
				{ type: 'text', text: 'What is in this screenshot?' },
				{
					type: 'file',
					file: {
						name: 'shot.png',
						mimeType: 'image/png',
						uri: 'data:image/png;base64,iVBORw0KGgo=',
					},
				},
			],
		} );
	} );

	it.each( [
		[
			'too many images',
			Array.from( { length: 5 }, () => ( {
				name: 'a.png',
				mimeType: 'image/png',
				dataBase64: 'AAAA',
			} ) ),
			'You can attach up to 4 images per message.',
		],
		[
			'an image over 5 MB',
			[
				{
					name: 'big.jpg',
					mimeType: 'image/jpeg',
					dataBase64: 'A'.repeat( Math.ceil( ( 5 * 1024 * 1024 * 4 ) / 3 ) + 4 ),
				},
			],
			'Images must be 5 MB or smaller.',
		],
		[
			'an unsupported type',
			[ { name: 'doc.pdf', mimeType: 'application/pdf', dataBase64: 'AAAA' } ],
			'Only PNG, JPEG, WebP and GIF images can be attached.',
		],
	] )( 'refuses %s without sending a request', async ( _case, images, message ) => {
		const fetchImpl = vi.fn();
		const events: SiteAgentEvent[] = [];
		for await ( const event of streamSiteAgentTurn(
			{ token: 'token', blogId: 123, sessionId: 'session-1', text: 'Look', images },
			fetchImpl
		) ) {
			events.push( event );
		}
		expect( events ).toEqual( [ { type: 'failed', message } ] );
		expect( fetchImpl ).not.toHaveBeenCalled();
	} );
} );

describe( 'isSiteAgentAvailable', () => {
	it.each( [
		[ 'a ready site agent', 200, { state: 'ready', enabled: true }, true ],
		[ 'a site with no runtime', 200, { state: 'none', enabled: false }, false ],
		[ 'a refused user', 403, { code: 'rest_forbidden' }, false ],
	] )( 'answers for %s', async ( _name, status, body, expected ) => {
		const fetchImpl = vi.fn( async () => Response.json( body, { status } ) );
		expect( await isSiteAgentAvailable( { token: 'token', blogId: 42 }, fetchImpl ) ).toBe(
			expected
		);
		expect( fetchImpl ).toHaveBeenCalledWith(
			'https://public-api.wordpress.com/wpcom/v2/sites/42/managed-agent-runtime/site-agent',
			{ headers: { Authorization: 'Bearer token' } }
		);
	} );
} );
