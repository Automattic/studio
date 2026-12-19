import { afterEach, beforeAll, expect, it, vi } from 'vitest';
import {
	getHostState,
	initialize,
	onLocalSitesResult,
	openLink,
	readLocalSites,
	sendMessage,
} from './bridge';
import type { LocalSite } from './types';

interface Message {
	id?: number;
	method?: string;
	params?: Record< string, unknown >;
}

// A host as the page sees it: it answers the page's requests and can send its own messages.
const host = {
	received: [] as Message[],
	answers: {} as Record< string, ( params: Message[ 'params' ] ) => unknown >,
	onmessage: undefined as ( ( message: unknown ) => void ) | undefined,
	start: async () => {},
	close: async () => {},
	async send( message: Message ) {
		host.received.push( message );
		if ( message.id === undefined || ! message.method ) {
			return;
		}
		const answer = host.answers[ message.method ];
		queueMicrotask(
			() =>
				host.onmessage?.(
					answer
						? { jsonrpc: '2.0', id: message.id, result: answer( message.params ) }
						: { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'Unsupported' } }
				)
		);
	},
	notify: ( method: string, params: object ) =>
		host.onmessage?.( { jsonrpc: '2.0', method, params } ),
};

// The page handles what the host sends after the current task.
const settle = () => new Promise( ( resolve ) => setTimeout( resolve ) );

const sites: LocalSite[] = [ { id: 'site-1', name: 'My Blog', path: '/sites/my-blog' } ];

beforeAll( async () => {
	host.answers[ 'ui/initialize' ] = () => ( {
		protocolVersion: '2026-01-26',
		hostInfo: { name: 'test-host', version: '1.0.0' },
		hostCapabilities: { openLinks: {} },
		hostContext: { theme: 'dark' },
	} );
	await initialize( host as Parameters< typeof initialize >[ 0 ] );
} );

afterEach( () => {
	host.received.length = 0;
	vi.restoreAllMocks();
} );

it( 'connects to the host and keeps what the host says about itself', async () => {
	expect( getHostState() ).toMatchObject( {
		status: 'ready',
		capabilities: { openLinks: {} },
		context: { theme: 'dark' },
	} );

	host.notify( 'ui/notifications/host-context-changed', { displayMode: 'fullscreen' } );
	await settle();

	expect( getHostState().context ).toMatchObject( { theme: 'dark', displayMode: 'fullscreen' } );
} );

it( 'reads the sites from a tool result, also when the host wraps it as JSON text', async () => {
	host.answers[ 'tools/call' ] = () => ( {
		content: [
			{ type: 'text', text: JSON.stringify( { content: [], _meta: { localSites: sites } } ) },
		],
	} );

	expect( await readLocalSites() ).toEqual( sites );
	expect( host.received[ 0 ] ).toMatchObject( {
		method: 'tools/call',
		params: { name: 'open_wordpress', arguments: {} },
	} );
} );

it( 'takes the sites from the tool result that opened the page', async () => {
	const read = vi.fn();
	onLocalSitesResult( ( result ) => read( result() ) );

	host.notify( 'ui/notifications/tool-result', { content: [], _meta: { localSites: sites } } );
	await settle();

	expect( read ).toHaveBeenCalledWith( sites );
} );

it( 'sends a message with the target that ChatGPT reads', async () => {
	host.answers[ 'ui/message' ] = () => ( {} );

	await sendMessage( { text: 'Build a site', openaiTarget: { target: 'new', send: false } } );

	expect( host.received[ 0 ].params ).toEqual( {
		role: 'user',
		content: [ { type: 'text', text: 'Build a site' } ],
		_meta: { 'openai/message': { target: 'new', send: false } },
	} );
} );

it( 'opens a link itself when the host does not', async () => {
	const open = vi.spyOn( window, 'open' ).mockReturnValue( null );
	delete host.answers[ 'ui/open-link' ];

	await openLink( 'https://wordpress.com' );

	expect( open ).toHaveBeenCalledWith( 'https://wordpress.com', '_blank', 'noopener' );
} );
