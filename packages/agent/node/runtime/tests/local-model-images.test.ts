import fs from 'fs';
import os from 'os';
import path from 'path';
import { SessionManager } from '@earendil-works/pi-coding-agent';
import { getProviderServices } from '@studio/providers/services';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createAgent } from '@studio/agent/node/agent';
import { getSharedBrowser } from '@studio/agent/node/browser-utils';
import { createFakeHost } from '../../tests/fake-host';

const roots = vi.hoisted( () => ( { config: '' } ) );

vi.mock( '@studio/common/lib/well-known-paths', async ( importOriginal ) => {
	const actual = await importOriginal< typeof import('@studio/common/lib/well-known-paths') >();
	return {
		...actual,
		getConfigDirectory: () => roots.config,
		getAiPayloadsPath: () => path.join( roots.config, 'ai-payloads' ),
	};
} );

vi.mock( '@studio/agent/node/browser-utils', () => ( { getSharedBrowser: vi.fn() } ) );

const SERVER = 'http://127.0.0.1:8000';

function sse( delta: object, finishReason: string ): Response {
	const chunks = [
		{ choices: [ { index: 0, delta: { role: 'assistant', ...delta } } ] },
		{ choices: [ { index: 0, delta: {}, finish_reason: finishReason } ] },
	];
	const body = chunks.map( ( chunk ) => `data: ${ JSON.stringify( chunk ) }\n\n` ).join( '' );
	return new Response( `${ body }data: [DONE]\n\n`, {
		headers: { 'Content-Type': 'text/event-stream' },
	} );
}

let root: string;

beforeEach( () => {
	root = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-local-images-' ) );
	roots.config = path.join( root, 'config' );
	vi.mocked( getSharedBrowser ).mockResolvedValue( {
		newPage: async () => ( {
			emulateMedia: vi.fn(),
			goto: vi.fn(),
			url: () => 'about:blank',
			route: vi.fn(),
			frames: () => [],
			waitForLoadState: async () => {},
			evaluate: async () => 900,
			addStyleTag: vi.fn(),
			screenshot: async () => Buffer.from( 'page-jpeg' ),
			close: vi.fn(),
		} ),
	} as never );
} );

afterEach( () => {
	vi.restoreAllMocks();
	fs.rmSync( root, { recursive: true, force: true } );
} );

// vLLM lists its models without saying which take images.
it.each( [ true, false ] )(
	'sends a vLLM model marked as seeing images (%s) its screenshots only then',
	async ( images ) => {
		const requests: string[] = [];
		vi.spyOn( globalThis, 'fetch' ).mockImplementation( async ( input, init ) => {
			const url = String( input );
			if ( url === `${ SERVER }/v1/models` ) {
				return Response.json( { data: [ { id: 'gemma', max_model_len: 128_000 } ] } );
			}
			if ( url === `${ SERVER }/v1/chat/completions` ) {
				requests.push( String( init?.body ) );
				return requests.length === 1
					? sse(
							{
								tool_calls: [
									{
										index: 0,
										id: 'call_1',
										type: 'function',
										function: {
											name: 'take_screenshot',
											arguments: '{"url":"http://localhost:8888/","display":false}',
										},
									},
								],
							},
							'tool_calls'
					  )
					: sse( { content: 'It looks right.' }, 'stop' );
			}
			return new Response( 'Not found', { status: 404 } );
		} );
		const ai = await getProviderServices( 'local-llm' ).ai!.model(
			{ method: 'server', baseUrl: `${ SERVER }/v1`, models: [ { name: 'gemma', images } ] },
			'local-llm/gemma',
			{}
		);
		const host = createFakeHost( root );
		host.imagesDirectory = () => root;

		await createAgent( { host } ).runTurn( {
			prompt: 'Check the home page.',
			session: SessionManager.inMemory( root ),
			ai,
			onEvent: () => {},
		} ).result;

		expect( requests ).toHaveLength( 2 );
		expect( requests[ 1 ] ).toContain( 'Screenshot captured' );
		const screenshot = `data:image/jpeg;base64,${ Buffer.from( 'page-jpeg' ).toString(
			'base64'
		) }`;
		expect( requests[ 1 ].includes( screenshot ) ).toBe( images );
	}
);
