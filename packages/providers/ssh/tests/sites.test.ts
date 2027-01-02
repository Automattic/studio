// @vitest-environment node
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import {
	createServer,
	request,
	type IncomingHttpHeaders,
	type IncomingMessage,
	type RequestListener,
} from 'node:http';
import { type AddressInfo } from 'node:net';
import path from 'node:path';
import { text } from 'node:stream/consumers';
import { setTimeout as sleep } from 'node:timers/promises';
import { normalizeContext, type AssistantMessage } from '@earendil-works/pi-ai';
import { describe, expect, it, vi } from 'vitest';
import { openSiteAddress, setSshAgentHost, startPreviewProxy } from '../../services';
import { sshSites } from '../sites';
import { useFakeServer } from './fake-ssh';
import type { SshSite } from '../descriptor';
import type { AiConnection } from '../../types';

const FAKE_WP = `#!/bin/sh
case "$*" in *--skip-plugins*|*--skip-themes*) exit 1 ;; esac
echo 'Notice: a plugin talks first'
case "$*" in
	*create_new_application_password*) exit 1 ;;
	*wp_create_agent_application_password*)
		case "$2" in
			*"function_exists( 'wp_create_agent_application_password' )"*"'error' => 'outdated_agents_api'"*"getenv( 'STUDIO_WP_USER' )"*"get_user_by( 'login', \\$wp_user ) ?: get_user_by( 'email', \\$wp_user )"*"'role' => 'administrator', 'number' => 2"*"1 === count( \\$admins )"*"'error' => 'wordpress_user'"*"wp_create_agent_application_password( \\$user->ID, 'WordPress Studio' )"*) ;;
			*) exit 1 ;;
		esac
		if [ -n "$FAKE_NO_SCOPED_PASSWORDS" ]; then
			printf '{"error":"outdated_agents_api"}\\n'; exit 0
		fi
		case "$STUDIO_WP_USER" in
			editor|"o'editor@example.com") login=editor ;;
			'') [ "\${FAKE_ADMINS:-1}" = 1 ] && login=boss ;;
		esac
		if [ -z "$login" ]; then
			printf '{"error":"wordpress_user"}\\n'; exit 0
		fi
		count=0; [ ! -f credentials-count ] || read -r count < credentials-count
		count=$((count + 1)); echo "$count" > credentials-count
		printf '{"user_login":"%s","password":"token-%s"}\\n' "$login" "$count" ;;
	*agents/create-channel*)
		printf '{"channel":{"id":3,"name":"Team","connector":"","threads":null}}\\n' ;;
	*"get_bloginfo( 'name' )"*)
		case "$2" in *"function_exists( 'wp_get_agents' )"*"method_exists( \\$agent, 'is_human_facing' ) && \\$agent->is_human_facing()"*) ;; *) exit 1 ;; esac
		agents='[]'
		home="\${FAKE_AGENT_ORIGIN:-https://acme.test}"
		[ "$FAKE_MULTISITE" = true ] && [ -n "$FAKE_URL" ] && home="https://$FAKE_URL"
		if [ -n "$FAKE_AGENTS" ]; then
			# wp_get_agents() includes editor and internal; only editor is human-facing.
			agents=$(printf '[{"id":"editor","name":"Editor","card":"%s/?rest_route=/agents-api/v1/agent/editor/agent-card.json","icon":"https://acme.test/editor.png"}]' "$home")
		fi
		printf '{"home":"%s","name":"Acme","contentDir":"%s/wp-content","multisite":%s,"network":%s,"agents":%s}\\n' "$home" "$PWD" "\${FAKE_MULTISITE:-false}" "\${FAKE_NETWORK:-[]}" "$agents" ;;
	*) exit 1 ;;
esac
`;

// The SSH stand-in is a POSIX executable script, which Windows cannot spawn as ssh.exe.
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
		vi.stubEnv( 'FAKE_NETWORK', '[{"name":"News","url":"https://news.acme.test/"}]' );
		vi.stubEnv( 'FAKE_AGENTS', '1' );
		await expect(
			sshSites.resolve!( undefined, { input: { host: 'deploy@acme.test', path: site() } } )
		).resolves.toMatchObject( {
			multisite: true,
			networkSites: [ { name: 'News', address: 'news.acme.test' } ],
			agents: [ { id: 'editor', name: 'Editor' } ],
		} );
	} );

	it( 'connects one site of a network by itself', async () => {
		const input = { host: 'deploy@acme.test', path: site(), site: 'https://News.acme.test/' };
		await expect( sshSites.resolve!( undefined, { input } ) ).rejects.toMatchObject( {
			code: 'ssh_probe',
		} );
		vi.stubEnv( 'FAKE_MULTISITE', 'true' );
		const remote = await sshSites.resolve!( undefined, { input } );
		expect( remote ).toMatchObject( {
			id: `deploy@acme.test:${ input.path }?site=news.acme.test`,
			url: 'https://news.acme.test',
		} );
		await expect( sshSites.resolve!( undefined, { id: remote.id } ) ).resolves.toEqual( remote );
	} );

	it.each( [ false, true ] )( 'probes a site by ID (Agents API: %s)', async ( available ) => {
		vi.stubEnv( 'FAKE_AGENTS', available ? '1' : '' );
		const fetchIcon = vi.fn(
			async () => new Response( 'png', { headers: { 'Content-Type': 'image/png' } } )
		);
		vi.stubGlobal( 'fetch', fetchIcon );
		const folder = site();
		const id = `ssh://deploy@acme.test:2222${ folder }`;
		const remote = await sshSites.resolve!( undefined, { id } ).finally( () =>
			vi.unstubAllGlobals()
		);
		expect( remote.id ).toBe( id );
		if ( available ) {
			expect( fetchIcon ).toHaveBeenCalledWith( 'https://acme.test/editor.png', expect.anything() );
			expect( remote.agents ).toEqual( [
				{ id: 'editor', name: 'Editor', icon: 'data:image/png;base64,cG5n' },
			] );
			expect( remote.agentCards ).toEqual( {
				editor: 'https://acme.test/?rest_route=/agents-api/v1/agent/editor/agent-card.json',
			} );
		} else {
			expect( remote ).not.toHaveProperty( 'agents' );
		}
	} );

	async function withAgent(
		wpUser: string | undefined,
		check: ( fixture: {
			folder: string;
			id: string;
			remote: SshSite;
			saved: Map< string, string >;
			run: () => Promise< AssistantMessage >;
			stream: ( signal?: AbortSignal ) => ReturnType< NonNullable< AiConnection[ 'stream' ] > >;
		} ) => Promise< void >,
		turn: RequestListener,
		protocolVersion = '1.0'
	) {
		const folder = site();
		const http = createServer( ( req, res ) => {
			if ( req.url?.endsWith( '/agent-card.json' ) ) {
				res.end(
					JSON.stringify( {
						name: 'Editor',
						supportedInterfaces: [
							{
								url: `http://${ req.headers.host }/wp-json/agents-api/v1/agent/editor`,
								protocolBinding: 'JSONRPC',
								protocolVersion,
							},
						],
						capabilities: { streaming: true },
						defaultInputModes: [ 'text/plain' ],
					} )
				);
				return;
			}
			turn( req, res );
		} );
		http.listen( 0, '127.0.0.1' );
		await once( http, 'listening' );
		try {
			const address = http.address();
			if ( ! address || typeof address === 'string' ) throw new Error( 'Expected TCP address' );
			vi.stubEnv( 'FAKE_AGENTS', '1' );
			vi.stubEnv( 'FAKE_AGENT_ORIGIN', `http://127.0.0.1:${ address.port }` );
			const remote = await sshSites.resolve!( undefined, {
				input: {
					host: 'deploy@acme.test',
					path: folder,
					php: '',
					...( wpUser === undefined ? {} : { wpUser } ),
				},
			} );
			const { id } = remote;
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
			const stream = ( signal?: AbortSignal ) => {
				const ai = sshSites.agent!( undefined, id, {
					agentId: 'editor',
					sessionId: 'chat',
					model: 'fast',
				} );
				return ai.stream!(
					ai.model,
					normalizeContext( { messages: [ { role: 'user', content: 'Hi', timestamp: 0 } ] } ),
					{ signal }
				);
			};
			await check( { folder, id, remote, saved, stream, run: () => stream().result() } );
		} finally {
			const closed = once( http, 'close' );
			http.close();
			http.closeAllConnections();
			await closed;
		}
	}

	it( 'creates a channel from the site’s menu, which picks no bots', async () => {
		const folder = site();
		await expect(
			sshSites.action!(
				undefined,
				'createChannel',
				{ name: 'Team', visibility: 'members' },
				{
					id: `deploy@acme.test:${ folder }`,
					name: 'Acme',
					url: 'https://acme.test',
					contentDir: `${ folder }/wp-content`,
				}
			)
		).resolves.toMatchObject( { id: '3', name: 'Team' } );
	} );

	it( 'approves a bot’s change, and reads who is asked, signed in as the user', async () => {
		const calls: { path?: string; auth?: string; body: unknown }[] = [];
		await withAgent(
			'editor',
			async ( { remote } ) => {
				const input = { approval: 'act_1', decision: 'accepted' };
				await sshSites.action!( undefined, 'resolveApproval', input, remote );
				const chosen = await sshSites.action!(
					undefined,
					'approvalMode',
					{ agent: 'editor' },
					remote
				);
				expect( chosen ).toEqual( { mode: 'approve' } );
				expect( calls ).toEqual( [
					{
						path: '/wp-json/wp-abilities/v1/abilities/agents/resolve-pending-action/run',
						auth: expect.stringMatching( /^Basic / ),
						body: { input: { action_id: 'act_1', decision: 'accepted' } },
					},
					// WordPress takes only GET for what doesn't change anything.
					{
						path: '/wp-json/wp-abilities/v1/abilities/agents/get-approval-mode/run?input%5Bagent%5D=editor',
						auth: expect.stringMatching( /^Basic / ),
						body: undefined,
					},
				] );
			},
			async ( req, res ) => {
				let body = '';
				for await ( const chunk of req ) body += chunk;
				calls.push( {
					path: req.url,
					auth: req.headers.authorization,
					body: body ? JSON.parse( body ) : undefined,
				} );
				res.setHeader( 'Content-Type', 'application/json' );
				res.end(
					JSON.stringify( req.method === 'GET' ? { mode: 'approve' } : { action_id: 'act_1' } )
				);
			}
		);
	} );

	it( 'uploads a file over the authenticated SSH forward before sending a URL-only turn', async () => {
		const calls: { path?: string; auth?: string; body: unknown }[] = [];
		const data = Buffer.alloc( 256 * 1024, 65 ).toString( 'base64' );
		const url = 'https://example.test/wp-content/uploads/menu.csv';
		await withAgent(
			'editor',
			async ( { remote, id } ) => {
				const file = ( await sshSites.action!(
					undefined,
					'uploadConversationFile',
					{
						agentId: 'editor',
						filename: 'Menu.csv',
						data,
					},
					remote
				) ) as import('../../types').SiteConversationFile;
				expect( file ).toEqual( { url, filename: 'menu.csv', mediaType: 'text/csv' } );
				const ai = sshSites.agent!( undefined, id, {
					agentId: 'editor',
					sessionId: 'chat',
					files: [ file ],
				} );
				const result = await ai.stream!(
					ai.model,
					normalizeContext( { messages: [ { role: 'user', content: '', timestamp: 0 } ] } )
				).result();
				expect( result.stopReason ).toBe( 'stop' );
				expect( calls ).toEqual( [
					{
						path: '/wp-json/wp-abilities/v1/abilities/agents/upload-file/run',
						auth: expect.stringMatching( /^Basic / ),
						body: { input: { filename: 'Menu.csv', data } },
					},
					{
						path: '/wp-json/agents-api/v1/agent/editor',
						auth: calls[ 0 ].auth,
						body: expect.objectContaining( {
							method: 'SendStreamingMessage',
							params: { message: expect.objectContaining( { parts: [ file ] } ) },
						} ),
					},
				] );
				const args = readFileSync( path.join( server.dir, 'args.log' ), 'utf8' );
				expect( args.match( / -W /g ) ).toHaveLength( 4 );
				expect( args ).not.toContain( data.slice( 0, 100 ) );
			},
			async ( req, res ) => {
				let body = '';
				for await ( const chunk of req ) body += chunk;
				calls.push( { path: req.url, auth: req.headers.authorization, body: JSON.parse( body ) } );
				if ( req.url?.endsWith( '/upload-file/run' ) ) {
					res.setHeader( 'Content-Type', 'application/json' );
					res.end(
						JSON.stringify( {
							url,
							filename: 'menu.csv',
							media_type: 'text/csv',
							attachment_id: 7,
							size: 256 * 1024,
						} )
					);
				} else {
					res.setHeader( 'Content-Type', 'text/event-stream' );
					res.end(
						'data: ' +
							JSON.stringify( {
								result: {
									message: {
										messageId: 'reply',
										role: 'ROLE_AGENT',
										parts: [ { text: 'Received' } ],
									},
								},
							} ) +
							'\n\n'
					);
				}
			}
		);
	} );

	const hello = { content: [ { type: 'text', text: 'Hello' } ] };
	const basic = ( login: string, password: string ) =>
		`Basic ${ Buffer.from( `${ login }:${ password }` ).toString( 'base64' ) }`;
	const reply: RequestListener = ( _req, res ) => {
		const frame = {
			result: {
				statusUpdate: {
					taskId: 'task',
					contextId: 'chat',
					status: {
						state: 'TASK_STATE_COMPLETED',
						message: { messageId: 'reply', role: 'ROLE_AGENT', parts: [ { text: 'Hello' } ] },
					},
				},
			},
		};
		res
			.writeHead( 200, { 'Content-Type': 'text/event-stream' } )
			.end( `data: ${ JSON.stringify( frame ) }\n\n` );
	};

	it( 'streams a reply from an SSH site on localhost through ssh, and reaches a public site directly', async () => {
		let finishReply: ( () => void ) | undefined;
		let message: unknown;
		let replyClosed: Promise< unknown > | undefined;
		const publicOrigin = 'https://acme.test';
		const direct = vi.fn( async ( url: string | URL ) => {
			if ( String( url ).endsWith( 'card.json' ) ) {
				return Response.json( {
					name: 'Editor',
					capabilities: { streaming: true },
					defaultInputModes: [ 'text/plain' ],
					supportedInterfaces: [
						{
							url: `${ publicOrigin }/agent`,
							protocolBinding: 'JSONRPC',
							protocolVersion: '1.0',
						},
					],
				} );
			}
			return Response.json( { result: { message: { parts: [ { text: 'Public reply' } ] } } } );
		} );
		await withAgent(
			'editor',
			async ( { remote, stream, run } ) => {
				vi.stubGlobal( 'fetch', direct );
				try {
					const turn = stream();
					for await ( const event of turn ) {
						if ( event.type === 'text_delta' && event.delta === 'Hel' ) finishReply?.();
					}
					expect( await turn.result() ).toMatchObject( hello );
					expect( message ).toMatchObject( {
						method: 'SendStreamingMessage',
						params: { message: { parts: [ { text: 'Hi' } ] } },
					} );
					expect( direct ).not.toHaveBeenCalled();
					const abort = new AbortController();
					const interrupted = stream( abort.signal );
					for await ( const event of interrupted ) {
						if ( event.type === 'text_delta' ) abort.abort();
					}
					expect( await interrupted.result() ).toMatchObject( { stopReason: 'aborted' } );
					await replyClosed;

					vi.stubEnv( 'FAKE_SSH_FAIL', 'Permission denied (publickey).' );
					await expect( run() ).resolves.toMatchObject( {
						stopReason: 'error',
						errorMessage: expect.stringContaining( 'didn’t accept your SSH key' ),
					} );

					remote.url = publicOrigin;
					remote.agentCards = { editor: `${ publicOrigin }/card.json` };
					await expect( run() ).resolves.toMatchObject( {
						content: [ { type: 'text', text: 'Public reply' } ],
					} );
					expect( direct.mock.calls.map( ( [ url ] ) => String( url ) ) ).toEqual( [
						`${ publicOrigin }/card.json`,
						`${ publicOrigin }/agent`,
					] );
				} finally {
					vi.unstubAllGlobals();
				}
			},
			async ( req, res ) => {
				const request = JSON.parse( await text( req ) );
				if ( request.method === 'CancelTask' ) {
					res.writeHead( 204 ).end();
					return;
				}
				replyClosed = once( res, 'close' );
				message = request;
				const frame = ( status: object ) =>
					`data: ${ JSON.stringify( {
						result: { statusUpdate: { taskId: 'task', status } },
					} ) }\n\n`;
				res.writeHead( 200, { 'Content-Type': 'text/event-stream' } );
				finishReply = () =>
					res.end(
						frame( {
							state: 'TASK_STATE_COMPLETED',
							message: { messageId: 'reply', parts: [ { text: 'Hello' } ] },
						} )
					);
				res.write(
					frame( {
						state: 'TASK_STATE_WORKING',
						message: { messageId: 'reply', parts: [ { text: 'Hel' } ] },
					} )
				);
			}
		);
	} );

	it( 'reads a chat’s file through SSH, from the site’s own address and without credentials', async () => {
		const seen: { url?: string; headers: IncomingHttpHeaders }[] = [];
		const website = createServer( ( req, res ) => {
			seen.push( { url: req.url, headers: req.headers } );
			if ( req.url === '/moved.png' ) {
				res.writeHead( 302, { Location: 'http://127.0.0.1/secret' } ).end();
			} else if ( req.url === '/uploads/menu.png' ) {
				res.writeHead( 200, { 'Content-Type': 'image/png; charset=binary' } ).end( 'png' );
			} else if ( req.url === '/uploads/video.mp4' ) {
				res.end( Buffer.alloc( 1_000_000 ) );
			} else {
				res.writeHead( 404 ).end( 'Not found' );
			}
		} );
		website.listen( 0, '127.0.0.1' );
		await once( website, 'listening' );
		const url = `http://127.0.0.1:${ ( website.address() as AddressInfo ).port }`;
		const folder = site();
		const remote = {
			id: `deploy@acme.test:${ folder }`,
			name: 'Acme',
			contentDir: `${ folder }/wp-content`,
			url,
		};
		setSshAgentHost( {
			findSite: async ( id ) => ( id === remote.id ? remote : undefined ),
			getKeychain: async () => undefined as never,
		} );
		const read = ( file: string ) => sshSites.openFile!( undefined, remote.id, file );
		try {
			const file = await read( `${ url }/uploads/menu.png` );
			expect( await file.text() ).toBe( 'png' );
			expect( Object.fromEntries( file.headers ) ).toMatchObject( {
				'content-type': 'image/png; charset=binary',
				// So a page or script from the site never runs as the app's own.
				'content-disposition': 'attachment',
				'x-content-type-options': 'nosniff',
			} );
			expect( seen[ 0 ].headers ).not.toHaveProperty( 'authorization' );
			expect( seen[ 0 ].headers.forwarded ).toBe( 'for=unknown' );
			expect( readFileSync( path.join( server.dir, 'args' ), 'utf8' ) ).toContain( '-W' );

			// The site closes the connection, and ssh ends, well before a slow reader has it all.
			let size = 0;
			for await ( const chunk of ( await read( `${ url }/uploads/video.mp4` ) ).body! ) {
				size += chunk.length;
				await sleep( 25 );
			}
			expect( size ).toBe( 1_000_000 );

			await expect( read( `${ url }/missing.png` ) ).rejects.toThrow( 'couldn’t be read' );
			await expect( read( `${ url }/moved.png` ) ).rejects.toThrow( 'couldn’t be read' );
			const requests = seen.length;
			for ( const other of [ 'http://127.0.0.1:1/a.png', 'https://example.test/a.png', 'nope' ] ) {
				await expect( read( other ) ).rejects.toThrow( 'couldn’t be read' );
			}
			expect( seen ).toHaveLength( requests );

			vi.stubEnv( 'FAKE_SSH_FAIL', 'Permission denied (publickey).' );
			await expect( read( `${ url }/uploads/menu.png` ) ).rejects.toThrow(
				'didn’t accept your SSH key'
			);
		} finally {
			website.close();
		}
	} );

	it( 'shows a site on localhost to a browser that signs in to the proxy', async () => {
		const seen: { url?: string; headers: IncomingHttpHeaders; body: string }[] = [];
		const website = createServer( async ( req, res ) => {
			seen.push( { url: req.url, headers: req.headers, body: await text( req ) } );
			res
				.writeHead( 302, { Location: '/wp-admin/', 'Set-Cookie': [ 'a=1', 'b=2' ] } )
				.end( 'moved' );
		} );
		website.listen( 0, '127.0.0.1' );
		await once( website, 'listening' );
		const url = `http://127.0.0.1:${ ( website.address() as AddressInfo ).port }`;
		const folder = site();
		const remote = { name: 'Acme', contentDir: `${ folder }/wp-content` };
		const id = `deploy@acme.test:${ folder }`;
		const proxy = await startPreviewProxy( { ...remote, id, url } );
		const visit = async ( password: string ) => {
			const visitRequest = request( {
				host: '127.0.0.1',
				port: proxy!.port,
				method: 'POST',
				path: `${ url }/wp-login.php`,
				headers: {
					Host: new URL( url ).host,
					'Proxy-Authorization': `Basic ${ Buffer.from( `studio:${ password }` ).toString(
						'base64'
					) }`,
				},
			} ).end( 'log=me' );
			const [ response ] = ( await once( visitRequest, 'response' ) ) as [ IncomingMessage ];
			return {
				status: response.statusCode,
				headers: response.headers,
				body: await text( response ),
			};
		};
		try {
			await expect( visit( 'guess' ) ).resolves.toMatchObject( { status: 407 } );
			expect( seen ).toEqual( [] );
			await expect( visit( proxy!.password ) ).resolves.toMatchObject( {
				status: 302,
				headers: { location: '/wp-admin/', 'set-cookie': [ 'a=1', 'b=2' ] },
				body: 'moved',
			} );
			expect( seen ).toMatchObject( [
				{ url: '/wp-login.php', headers: { host: new URL( url ).host }, body: 'log=me' },
			] );
			expect( seen[ 0 ].headers ).not.toHaveProperty( 'proxy-authorization' );
			expect( seen[ 0 ].headers.forwarded ).toBe( 'for=unknown' );
			expect( readFileSync( path.join( server.dir, 'args' ), 'utf8' ) ).toContain( '-W' );

			vi.stubEnv( 'FAKE_SSH_FAIL', 'Permission denied (publickey).' );
			await expect( visit( proxy!.password ) ).resolves.toMatchObject( {
				status: 502,
				body: expect.stringContaining( 'didn’t accept your SSH key' ),
			} );
			await expect(
				startPreviewProxy( { ...remote, id, url: 'https://acme.test' } )
			).resolves.toBeUndefined();
		} finally {
			website.close();
		}
	} );

	it(
		'opens a site on localhost to any browser here, at its own address, while the port is free',
		{ timeout: 15_000 },
		async () => {
			// Only the fake server reaches this one: it answers in place of the port the site names.
			// Slower than the address stays open unused, which a page still loading must not count as.
			const website = createServer( async ( req, res ) => {
				await new Promise( ( resolve ) => setTimeout( resolve, 1500 ) );
				res
					.writeHead( 200, { 'Content-Type': 'text/plain' } )
					.end(
						[
							req.headers.host,
							req.url,
							req.headers.forwarded,
							req.headers[ 'x-forwarded-for' ],
							req.headers[ 'x-studio-admin-secret' ],
						].join()
					);
			} );
			website.listen( 0, '127.0.0.1' );
			await once( website, 'listening' );
			vi.stubEnv( 'FAKE_SSH_PORT', String( ( website.address() as AddressInfo ).port ) );
			// On every address, which macOS lets another server take a part of.
			const holder = createServer().listen( 0, '::' );
			await once( holder, 'listening' );
			const { port } = holder.address() as AddressInfo;
			const url = `http://localhost:${ port }`;
			const folder = site();
			const remote = {
				id: `deploy@acme.test:${ folder }`,
				name: 'Acme',
				url,
				contentDir: `${ folder }/wp-content`,
			};
			try {
				await expect( openSiteAddress( remote ) ).rejects.toThrow( `port ${ port }` );
				holder.close();
				await once( holder, 'close' );

				await openSiteAddress( remote, 1000 );
				await openSiteAddress( remote, 1000 );
				// Studio on the server signs in requests from its own computer, so this one says it isn't.
				const page = await fetch( `${ url }/hello/?a=1`, {
					headers: { 'X-Forwarded-For': '127.0.0.1', 'X-Studio-Admin-Secret': 'here' },
				} );
				expect( await page.text() ).toBe( `localhost:${ port },/hello/?a=1,for=unknown,,` );
				const rebound = request( {
					host: '127.0.0.1',
					port,
					headers: { Host: 'evil.test' },
				} ).end();
				const [ refused ] = ( await once( rebound, 'response' ) ) as [ IncomingMessage ];
				expect( refused.statusCode ).toBe( 403 );
				refused.resume();

				// Idle, it frees the port for a local site.
				await vi.waitFor(
					async () => {
						const local = createServer().listen( port, '127.0.0.1' );
						await once( local, 'listening' );
						local.close();
					},
					{ timeout: 4000 }
				);
			} finally {
				holder.close();
				website.close();
			}
		}
	);

	it( 'reads the conversations the agent keeps on the site', async () => {
		const requests: { headers: IncomingHttpHeaders; body: string }[] = [];
		let passwords = 0;
		await withAgent(
			'editor',
			async ( { id } ) => {
				const [ list ] = await Promise.all( [
					sshSites.conversations!.list( undefined, id, 'editor' ),
					sshSites.conversations!.list( undefined, id, 'editor' ),
				] );
				expect( list ).toEqual( [
					{ id: 'u1-abc', title: undefined, updatedAt: '2026-12-22T21:30:18+00:00' },
				] );
				passwords = new Set( requests.map( ( { headers } ) => headers.authorization ) ).size;
				await expect(
					sshSites.conversations!.get( undefined, id, 'editor', 'u1-abc' )
				).resolves.toMatchObject( {
					messages: [
						{ role: 'user', text: 'Is the site up?', author: 'Chris Huber', agent: undefined },
						{ role: 'assistant', text: 'Yes.', author: undefined, agent: 'franklin' },
					],
				} );
			},
			async ( req, res ) => {
				const body = await text( req );
				requests.push( { headers: req.headers, body } );
				const { params } = JSON.parse( body );
				const message = ( role: string, words: string, metadata: object | null ) => ( {
					kind: 'message',
					messageId: words,
					role,
					parts: [ { kind: 'text', text: words } ],
					metadata,
				} );
				const task = {
					kind: 'task',
					id: 'u1-abc',
					contextId: 'u1-abc',
					status: { state: 'completed', timestamp: '2026-12-22T21:30:18+00:00' },
					metadata: { title: null, source: null, messageCount: 2 },
					history: params.contextId && [
						message( 'user', 'Is the site up?', { author: 'Chris Huber' } ),
						message( 'agent', 'Yes.', { agent: 'franklin', author: null } ),
					],
				};
				res.end( JSON.stringify( { jsonrpc: '2.0', id: 1, result: { tasks: [ task ] } } ) );
			}
		);
		expect( passwords ).toBe( 1 );
		expect( requests ).toHaveLength( 3 );
		// With the 1.0 version, the site lists single turns.
		expect( requests.every( ( { headers } ) => ! headers[ 'a2a-version' ] ) ).toBe( true );
	} );

	it.each( [
		{ wpUser: 'editor', admins: '2', login: 'editor' },
		{ wpUser: " o'editor@example.com ", admins: '2', login: 'editor' },
		{ wpUser: '', admins: '1', login: 'boss' },
		{ wpUser: undefined, admins: '2', login: undefined },
		{ wpUser: undefined, admins: '0', login: undefined },
		{ wpUser: 'missing', admins: '1', login: undefined },
	] )(
		'selects a WordPress user ($wpUser, $admins admins)',
		async ( { wpUser, admins, login } ) => {
			vi.stubEnv( 'FAKE_ADMINS', admins );
			const turn = vi.fn( reply );
			await withAgent(
				wpUser,
				async ( { folder, remote, saved, run } ) => {
					expect( remote.wpUser ).toBe( wpUser?.trim() || undefined );
					if ( login ) {
						await expect( run() ).resolves.toMatchObject( hello );
						expect( turn ).toHaveBeenCalledOnce();
						expect( turn.mock.calls[ 0 ][ 0 ].headers.authorization ).toBe(
							basic( login, 'token-1' )
						);
						expect( saved.size ).toBe( 1 );
					} else {
						await expect( run() ).resolves.toMatchObject( {
							stopReason: 'error',
							errorMessage: 'Enter an existing WordPress user in the site’s connection settings.',
						} );
						expect( turn ).not.toHaveBeenCalled();
						expect( saved.size ).toBe( 0 );
						expect( existsSync( path.join( folder, 'credentials-count' ) ) ).toBe( false );
					}
				},
				turn
			);
		}
	);

	it( 'asks to update Agents API without reusing a legacy full password', async () => {
		vi.stubEnv( 'FAKE_NO_SCOPED_PASSWORDS', '1' );
		const turn = vi.fn( reply );
		await withAgent(
			undefined,
			async ( { folder, id, saved, run } ) => {
				const legacyKey = `ssh.agent.${ createHash( 'sha256' ).update( id ).digest( 'hex' ) }`;
				saved.set( legacyKey, JSON.stringify( { user_login: 'boss', password: 'legacy' } ) );
				await expect( run() ).resolves.toMatchObject( {
					stopReason: 'error',
					errorMessage: 'Update the site’s Agents API to use agent-scoped application passwords.',
				} );
				expect( turn ).not.toHaveBeenCalled();
				expect( [ ...saved.keys() ] ).toEqual( [ legacyKey ] );
				expect( existsSync( path.join( folder, 'credentials-count' ) ) ).toBe( false );
			},
			turn
		);
	} );

	it( 'asks to update Agents API when the agent has no A2A 1.0 interface', async () => {
		const turn = vi.fn( reply );
		await withAgent(
			undefined,
			async ( { saved, run } ) => {
				await expect( run() ).resolves.toMatchObject( {
					stopReason: 'error',
					errorMessage: 'Update the site’s Agents API to use A2A 1.0.',
				} );
				expect( turn ).not.toHaveBeenCalled();
				expect( saved.size ).toBe( 0 );
			},
			turn,
			'0.3'
		);
	} );

	it.each( [ 401, 403 ] )(
		'refreshes a rejected password only on 401 (HTTP %s)',
		async ( status ) => {
			const requests: { auth?: string; body: unknown }[] = [];
			const first = basic( 'boss', 'token-1' );
			const second = basic( 'boss', 'token-2' );
			let accepted = first;
			await withAgent(
				undefined,
				async ( { folder, saved, run } ) => {
					expect( saved.size ).toBe( 0 );
					await expect( run() ).resolves.toMatchObject( hello );
					await expect( run() ).resolves.toMatchObject( hello );
					accepted = second;
					if ( status === 401 ) {
						await expect( run() ).resolves.toMatchObject( hello );
						await expect( run() ).resolves.toMatchObject( hello );
					} else {
						await expect( run() ).resolves.toMatchObject( {
							stopReason: 'error',
							errorMessage: 'A2A SendStreamingMessage: HTTP 403',
						} );
					}
					expect( saved.size ).toBe( 1 );
					expect( readFileSync( path.join( folder, 'credentials-count' ), 'utf8' ).trim() ).toBe(
						status === 401 ? '2' : '1'
					);
					expect( requests.map( ( { auth } ) => auth ) ).toEqual( [
						first,
						first,
						first,
						...( status === 401 ? [ second, second ] : [] ),
					] );
					for ( const { body } of requests ) {
						expect( body ).toMatchObject( {
							method: 'SendStreamingMessage',
							params: { message: { contextId: 'chat' }, metadata: { model: 'fast' } },
						} );
					}
					if ( status === 401 ) {
						accepted = '';
						await expect( run() ).resolves.toMatchObject( {
							stopReason: 'error',
							errorMessage: 'A2A SendStreamingMessage: HTTP 401',
						} );
						expect( readFileSync( path.join( folder, 'credentials-count' ), 'utf8' ).trim() ).toBe(
							'3'
						);
					}
				},
				async ( req, res ) => {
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
					reply( req, res );
				}
			);
		}
	);

	it( 'says what to fix when the server refuses the key', async () => {
		vi.stubEnv( 'FAKE_SSH_FAIL', 'deploy@acme.test: Permission denied (publickey).' );
		await expect(
			sshSites.resolve!( undefined, { input: { host: 'deploy@acme.test', path: site() } } )
		).rejects.toMatchObject( { code: 'ssh_auth' } );
	} );
} );
