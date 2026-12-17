import { attachSiteSshKey } from '@studio/providers/wpcom/browser';
import { devLog } from './dev-log';
import type { LiveSiteAccess, LiveSiteFiles } from '@studio/providers';

/*
 * Development only: a site's WP-CLI and files through a WordPress.com sandbox's MCP tools
 * (wpcom/site-wp-cli-run and wpcom/site-files-*) instead of this browser's SSH client. The app's
 * dev server proxies /__dev/sandbox-mcp to the sandbox (apps/ui/vite.config.ts), which runs each
 * command on the site. Turned on with VITE_DEV_SANDBOX_MCP=1 in apps/ui/.env.local, in dev builds only.
 */

const ROOT = '/srv/htdocs';
const DRAFTS = '/srv/.studio-sync/drafts';
const REVISION = '2026-07-28';

function devEnv(): Record< string, string | boolean | undefined > | undefined {
	const env = ( import.meta as unknown as { env?: Record< string, string | boolean | undefined > } )
		.env;
	return env?.DEV ? env : undefined;
}

export function sandboxMcpEnabled(): boolean {
	return devEnv()?.VITE_DEV_SANDBOX_MCP === '1';
}

// When the sandbox key was last sent to each site: it lasts two hours from then.
const keySent = new Map< number, number >();

// The sandbox reaches the site over its own key (VITE_DEV_EXTRA_SSH_KEY), which this sends the site,
// as the app sends its own, and renews well before it expires.
async function sendSandboxKey( token: string, siteId: number ): Promise< void > {
	const key = devEnv()?.VITE_DEV_EXTRA_SSH_KEY;
	if (
		typeof key !== 'string' ||
		! key.trim() ||
		Date.now() - ( keySent.get( siteId ) ?? 0 ) < 60 * 60 * 1000
	) {
		return;
	}
	const report = devLog;
	try {
		const address = await attachSiteSshKey( token, siteId, key.trim(), 'sandbox' );
		if ( ! address ) {
			throw new Error( 'the site has no SSH in its plan' );
		}
		keySent.set( siteId, Date.now() );
		report( `[dev] sandbox SSH key on site ${ siteId }: ${ address.user }@${ address.host }` );
	} catch ( error ) {
		report(
			`[dev] sandbox SSH key on site ${ siteId } failed: ${
				error instanceof Error ? error.message : String( error )
			}`
		);
		throw error;
	}
}

class SandboxMcpError extends Error {}

async function callTool(
	token: string,
	siteId: number,
	ability: string,
	args: Record< string, unknown >
): Promise< Record< string, unknown > > {
	const name = ability.replace( '/', '-' );
	const response = await fetch( '/__dev/sandbox-mcp', {
		method: 'POST',
		headers: {
			Authorization: `Bearer ${ token }`,
			'Content-Type': 'application/json',
			Accept: 'application/json, text/event-stream',
			'Mcp-Protocol-Version': REVISION,
			'Mcp-Method': 'tools/call',
			'Mcp-Name': name,
		},
		body: JSON.stringify( {
			jsonrpc: '2.0',
			id: 1,
			method: 'tools/call',
			params: {
				name,
				arguments: { wpcom_site: String( siteId ), ...args },
				_meta: {
					'io.modelcontextprotocol/protocolVersion': REVISION,
					'io.modelcontextprotocol/clientCapabilities': {},
					'io.modelcontextprotocol/clientInfo': { name: 'wordpress-studio-dev', version: '1.0.0' },
				},
			},
		} ),
	} );
	const text = await response.text();
	let body: { result?: Record< string, unknown >; error?: { message?: string } } = {};
	try {
		body = JSON.parse( text );
	} catch {
		throw new SandboxMcpError(
			`The sandbox MCP answered ${ response.status } without JSON: ${ text.slice( 0, 200 ) }`
		);
	}
	const result = body.result as
		| {
				isError?: boolean;
				structuredContent?: Record< string, unknown >;
				content?: { text?: string }[];
		  }
		| undefined;
	if ( body.error || ! result || result.isError || ! result.structuredContent ) {
		const reason = result?.content?.[ 0 ]?.text ?? body.error?.message;
		throw new SandboxMcpError(
			typeof reason === 'string' ? reason : `${ name } failed (HTTP ${ response.status }).`
		);
	}
	return result.structuredContent;
}

function base64( bytes: Uint8Array ): string {
	let binary = '';
	for ( let at = 0; at < bytes.length; at += 0x8000 ) {
		binary += String.fromCharCode( ...bytes.subarray( at, at + 0x8000 ) );
	}
	return btoa( binary );
}

function unbase64( text: string ): Uint8Array {
	return Uint8Array.from( atob( text ), ( char ) => char.charCodeAt( 0 ) );
}

async function readAll( stream: ReadableStream< Uint8Array > ): Promise< Uint8Array > {
	const chunks: Uint8Array[] = [];
	const reader = stream.getReader();
	for (;;) {
		const { done, value } = await reader.read();
		if ( done ) {
			break;
		}
		chunks.push( value );
	}
	const bytes = new Uint8Array( chunks.reduce( ( length, chunk ) => length + chunk.length, 0 ) );
	let offset = 0;
	for ( const chunk of chunks ) {
		bytes.set( chunk, offset );
		offset += chunk.length;
	}
	return bytes;
}

export async function openSiteOverSandboxMcp(
	token: string,
	site: { id: number; url: string }
): Promise< LiveSiteAccess > {
	await sendSandboxKey( token, site.id );
	const call = async ( ability: string, args: Record< string, unknown > ) => {
		await sendSandboxKey( token, site.id );
		const started = Date.now();
		try {
			const result = await callTool( token, site.id, ability, args );
			devLog(
				`[dev] sandbox MCP ${ ability } on site ${ site.id }: ok in ${ Date.now() - started } ms`
			);
			return result;
		} catch ( error ) {
			devLog(
				`[dev] sandbox MCP ${ ability } on site ${ site.id }: error in ${
					Date.now() - started
				} ms: ${ error instanceof Error ? error.message : String( error ) }`
			);
			throw error;
		}
	};

	const wpCli: LiveSiteAccess[ 'wpCli' ] = async ( args, io ) => {
		const stdin = io?.stdin ? await readAll( io.stdin ) : undefined;
		const result = await call( 'wpcom/site-wp-cli-run', {
			args,
			...( stdin ? { stdin: base64( stdin ), stdin_encoding: 'base64' } : {} ),
		} );
		const stdout = String( result.stdout ?? '' );
		if ( io?.stdout ) {
			const writer = io.stdout.getWriter();
			await writer.write( new TextEncoder().encode( stdout ) );
			await writer.close();
		}
		return {
			exitCode: Number( result.exit_code ?? 1 ),
			stdout: io?.stdout ? '' : stdout,
			stderr: String( result.stderr ?? '' ),
		};
	};

	const files: LiveSiteFiles = {
		read: async ( file, write = false ) => {
			const result = await call( 'wpcom/site-files-read', { path: file, writable: write } ).catch(
				( error: Error ) => {
					throw /does not exist|is not a file/.test( error.message )
						? new Error( `ENOENT: no such file or directory, access '${ file }'` )
						: error;
				}
			);
			const content = String( result.content ?? '' );
			return result.encoding === 'base64'
				? unbase64( content )
				: new TextEncoder().encode( content );
		},
		write: async ( file, content ) => {
			await call( 'wpcom/site-files-write', {
				path: file,
				...( typeof content === 'string'
					? { content }
					: { content: base64( content ), encoding: 'base64' } ),
			} );
		},
		mkdir: async ( folder ) => {
			const result = await call( 'wpcom/site-wp-cli-run', {
				args: [
					'eval',
					`wp_mkdir_p( ${ JSON.stringify( folder ) } ) || exit( 1 );`,
					'--skip-plugins',
					'--skip-themes',
				],
			} );
			if ( Number( result.exit_code ) !== 0 ) {
				throw new Error(
					`${ folder } could not be made: ${ String( result.stderr ?? '' ).trim() }`
				);
			}
		},
		type: async ( file ) => {
			const { type } = await call( 'wpcom/site-files-list', { path: file, limit: 1 } );
			return type === 'file' || type === 'directory' ? type : undefined;
		},
		list: async ( folder ) => {
			const { entries } = await call( 'wpcom/site-files-list', { path: folder, limit: 5000 } );
			return ( ( entries as { name: string }[] | undefined ) ?? [] ).map( ( entry ) => entry.name );
		},
		glob: async ( pattern, folder, { ignore, limit } ) => {
			const { matches } = await call( 'wpcom/site-files-list', {
				path: folder,
				pattern,
				ignore,
				limit: Math.min( 5000, Math.max( 1, Math.floor( limit ) ) ),
			} );
			return ( matches as string[] | undefined ) ?? [];
		},
		grep: async ( { pattern, path, glob, ignoreCase, literal, context, limit } ) => {
			const { matches } = await call( 'wpcom/site-files-search', {
				pattern,
				...( path ? { path } : {} ),
				...( glob ? { glob } : {} ),
				ignore_case: !! ignoreCase,
				literal: !! literal,
				context: Math.min( 20, Math.max( 0, Math.floor( context ?? 0 ) ) ),
				limit: Math.min( 2000, Math.max( 1, Math.floor( limit ) ) ),
			} );
			return String( matches ?? '' );
		},
	};

	devLog( `[dev] site ${ site.id } opened through the sandbox MCP; the browser SSH client is off` );
	return {
		path: ROOT,
		url: site.url,
		drafts: DRAFTS,
		via: 'the WordPress.com MCP tools of a wpcom sandbox (wpcom/site-wp-cli-run and wpcom/site-files-*), which run each command on the site; nothing in this app connects to the site over SSH',
		wpCli,
		files,
		close: async () => undefined,
	};
}
