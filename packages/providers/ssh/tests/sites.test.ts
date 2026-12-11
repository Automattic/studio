// @vitest-environment node
import { once } from 'node:events';
import { mkdirSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { normalizeContext } from '@earendil-works/pi-ai';
import { describe, expect, it, vi } from 'vitest';
import { setSshAgentHost } from '../../services';
import { sshSites } from '../sites';
import { useFakeServer } from './fake-ssh';

const FAKE_WP = `#!/bin/sh
case "$*" in *--skip-plugins*|*--skip-themes*) exit 1 ;; esac
echo 'Notice: a plugin talks first'
case "$*" in
	*create_new_application_password*)
		case "$*" in *"'role' => 'administrator', 'orderby' => 'ID', 'order' => 'ASC'"*"'name' => 'WordPress Studio'"*) ;; *) exit 1 ;; esac
		count=0; [ ! -f credentials-count ] || read -r count < credentials-count
		count=$((count + 1)); echo "$count" > credentials-count
		printf '{"user_login":"boss","password":"token-%s"}\\n' "$count" ;;
	*"get_bloginfo( 'name' )"*)
		case "$2" in *"function_exists( 'wp_get_agents' )"*"method_exists( \\$agent, 'is_human_facing' ) && \\$agent->is_human_facing()"*) ;; *) exit 1 ;; esac
		agents='[]'
		home="\${FAKE_AGENT_ORIGIN:-https://acme.test}"
		if [ -n "$FAKE_AGENTS" ]; then
			# wp_get_agents() includes editor and internal; only editor is human-facing.
			agents=$(printf '[{"id":"editor","name":"Editor","card":"%s/?rest_route=/agents-api/v1/agent/editor/agent-card.json"}]' "$home")
		fi
		printf '{"home":"%s","name":"Acme","contentDir":"%s/wp-content","multisite":%s,"agents":%s}\\n' "$home" "$PWD" "\${FAKE_MULTISITE:-false}" "$agents" ;;
	*) exit 1 ;;
esac
`;

describe.skipIf( process.platform === 'win32' )( 'connecting an SSH site', () => {
	const server = useFakeServer( FAKE_WP );
	const site = () => {
		const folder = path.join( server.dir, 'it’s a site' );
		mkdirSync( folder, { recursive: true } );
		return folder;
	};

	it( 'reads the site in the folder, trusting a new host only now', async () => {
		const folder = site();
		await expect(
			sshSites.resolve!( undefined, {
				input: { host: 'deploy@acme.test', path: `${ folder }/`, php: '' },
			} )
		).resolves.toEqual( {
			id: `deploy@acme.test:${ folder }`,
			name: 'Acme',
			url: 'https://acme.test',
			contentDir: `${ folder }/wp-content`,
		} );
		expect( readFileSync( path.join( server.dir, 'args' ), 'utf8' ) ).toContain(
			'StrictHostKeyChecking=accept-new'
		);
	} );

	it( 'connects a multisite network with its human-facing agents', async () => {
		vi.stubEnv( 'FAKE_MULTISITE', 'true' );
		vi.stubEnv( 'FAKE_AGENTS', '1' );
		await expect(
			sshSites.resolve!( undefined, { input: { host: 'deploy@acme.test', path: site() } } )
		).resolves.toMatchObject( {
			multisite: true,
			agents: [ { id: 'editor', name: 'Editor' } ],
		} );
	} );

	it.each( [ false, true ] )( 'probes a site by ID (Agents API: %s)', async ( available ) => {
		vi.stubEnv( 'FAKE_AGENTS', available ? '1' : '' );
		const folder = site();
		const id = `ssh://deploy@acme.test:2222${ folder }`;
		const remote = await sshSites.resolve!( undefined, { id } );
		expect( remote.id ).toBe( id );
		if ( available ) {
			expect( remote.agents ).toEqual( [ { id: 'editor', name: 'Editor' } ] );
			expect( remote.agentCards ).toEqual( {
				editor: 'https://acme.test/?rest_route=/agents-api/v1/agent/editor/agent-card.json',
			} );
		} else {
			expect( remote ).not.toHaveProperty( 'agents' );
		}
	} );

	it.each( [ 401, 403 ] )(
		'streams and replaces a password rejected with HTTP %s',
		async ( status ) => {
			const folder = site();
			const id = `deploy@acme.test:${ folder }`;
			const requests: { auth?: string; body: unknown }[] = [];
			const basic = ( password: string ) =>
				`Basic ${ Buffer.from( `boss:${ password }` ).toString( 'base64' ) }`;
			let accepted = basic( 'token-1' );
			const http = createServer( async ( req, res ) => {
				if ( req.url?.endsWith( '/agent-card.json' ) ) {
					res.end(
						JSON.stringify( {
							url: `http://${ req.headers.host }/wp-json/agents-api/v1/agent/editor`,
							name: 'Editor',
							capabilities: { streaming: true },
							defaultInputModes: [ 'text/plain' ],
						} )
					);
					return;
				}
				if ( req.url !== '/wp-json/agents-api/v1/agent/editor' ) {
					res.writeHead( 404 ).end();
					return;
				}
				let body = '';
				for await ( const chunk of req ) body += chunk;
				requests.push( { auth: req.headers.authorization, body: JSON.parse( body ) } );
				if ( req.headers.authorization !== accepted ) {
					res.writeHead( status ).end();
					return;
				}
				const frame = {
					result: {
						kind: 'status-update',
						taskId: 'task',
						final: true,
						status: { state: 'completed', message: { parts: [ { kind: 'text', text: 'Hello' } ] } },
					},
				};
				res
					.writeHead( 200, { 'Content-Type': 'text/event-stream' } )
					.end( `data: ${ JSON.stringify( frame ) }\n\n` );
			} );
			http.listen( 0, '127.0.0.1' );
			await once( http, 'listening' );
			try {
				const address = http.address();
				if ( ! address || typeof address === 'string' ) throw new Error( 'Expected TCP address' );
				vi.stubEnv( 'FAKE_AGENTS', '1' );
				vi.stubEnv( 'FAKE_AGENT_ORIGIN', `http://127.0.0.1:${ address.port }` );
				const remote = await sshSites.resolve!( undefined, { id } );
				const saved = new Map< string, string >();
				setSshAgentHost( {
					findSite: async ( siteId ) => ( siteId === id ? remote : undefined ),
					getKeychain: async () => ( {
						read: async ( key ) => saved.get( key ),
						write: async ( key, value ) => {
							saved.set( key, value );
						},
					} ),
				} );
				const run = () => {
					const ai = sshSites.agent!( undefined, id, {
						agentId: 'editor',
						sessionId: 'chat',
						model: 'fast',
					} );
					return ai.stream!(
						ai.model,
						normalizeContext( { messages: [ { role: 'user', content: 'Hi', timestamp: 0 } ] } )
					).result();
				};
				expect( saved.size ).toBe( 0 );
				await expect( run() ).resolves.toMatchObject( {
					content: [ { type: 'text', text: 'Hello' } ],
				} );
				accepted = basic( 'token-2' );
				await expect( run() ).resolves.toMatchObject( {
					content: [ { type: 'text', text: 'Hello' } ],
				} );
				await expect( run() ).resolves.toMatchObject( {
					content: [ { type: 'text', text: 'Hello' } ],
				} );
				expect( saved.size ).toBe( 1 );
				expect( readFileSync( path.join( folder, 'credentials-count' ), 'utf8' ).trim() ).toBe(
					'2'
				);
				expect( requests.map( ( { auth } ) => auth ) ).toEqual( [
					basic( 'token-1' ),
					basic( 'token-1' ),
					basic( 'token-2' ),
					basic( 'token-2' ),
				] );
				for ( const { body } of requests ) {
					expect( body ).toMatchObject( {
						method: 'message/stream',
						params: { message: { contextId: 'chat' }, metadata: { model: 'fast' } },
					} );
				}
				accepted = '';
				await expect( run() ).resolves.toMatchObject( {
					stopReason: 'error',
					errorMessage: `A2A message/stream: HTTP ${ status }`,
				} );
				expect( readFileSync( path.join( folder, 'credentials-count' ), 'utf8' ).trim() ).toBe(
					'3'
				);
			} finally {
				const closed = once( http, 'close' );
				http.close();
				http.closeAllConnections();
				await closed;
			}
		}
	);

	it( 'says what to fix when the server refuses the key', async () => {
		vi.stubEnv( 'FAKE_SSH_FAIL', 'deploy@acme.test: Permission denied (publickey).' );
		await expect(
			sshSites.resolve!( undefined, { input: { host: 'deploy@acme.test', path: site() } } )
		).rejects.toMatchObject( { code: 'ssh_auth' } );
	} );
} );
