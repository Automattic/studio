import { wpcomClient } from '@studio/providers/wpcom/browser';
import { readSetting, readSettings, writeSettings } from './settings';
import { kvGet, kvSet } from './store';

// The sites made here that the agent changes through their own MCP server alone, with no SSH:
// a setting all the user's browsers share.
const MCP_SITES = 'mcp-sites';

const CREDENTIALS_PREFIX = 'site-mcp:';
const PROTOCOL_VERSION = '2025-11-25';
const CLIENT = { name: 'wordpress-studio', version: '1.0.0' };

// The starter sites whose setup finished: one that stopped partway is set up again before a chat.
const STARTERS_DONE = 'mcp-starters-done';

// The shared worker keeps the settings it read first: a site the page marked since is read again.
async function listed( name: string, siteId: number ) {
	const has = ( settings: Record< string, unknown > ) =>
		( ( settings[ name ] as number[] | undefined ) ?? [] ).includes( siteId );
	return has( await readSettings() ) || has( await readSettings( { fresh: true } ) );
}

async function list( name: string, siteId: number ) {
	const sites = ( await readSetting< number[] >( name ) ) ?? [];
	if ( ! sites.includes( siteId ) ) {
		await writeSettings( { [ name ]: [ ...sites, siteId ] } );
	}
}

export const isMcpSite = ( siteId: number ) => listed( MCP_SITES, siteId );
export const markMcpSite = ( siteId: number ) => list( MCP_SITES, siteId );
export const isStarterDone = ( siteId: number ) => listed( STARTERS_DONE, siteId );
export const markStarterDone = ( siteId: number ) => list( STARTERS_DONE, siteId );

interface Credentials {
	user: string;
	password: string;
}

/**
 * The application password this browser signs in to the site with. WordPress.com's token makes
 * one through the site's REST API, so each browser has its own and none leaves it but to the site.
 */
async function credentials( token: string, siteId: number ): Promise< Credentials > {
	const key = `${ CREDENTIALS_PREFIX }${ siteId }`;
	const kept = await kvGet< Credentials >( key );
	if ( kept ) {
		return kept;
	}
	const request = wpcomClient( token ).req;
	const me = ( await request.get(
		{ apiNamespace: 'wp/v2', path: `/sites/${ siteId }/users/me` },
		{ context: 'edit' }
	) ) as { username?: string; slug?: string };
	const name = `WordPress Studio (${ new Date().toISOString().slice( 0, 10 ) })`;
	// WordPress.com's `wp/v2` proxy has no route for application passwords: Jetpack's proxy, which
	// reaches any route of the site as the signed-in user, makes it.
	const answer = ( await request.post(
		{ path: `/jetpack-blogs/${ siteId }/rest-api/` },
		{},
		{
			path: '/wp/v2/users/me/application-passwords',
			body: JSON.stringify( { name } ),
			json: true,
		}
	) ) as { data?: { password?: string }; password?: string };
	const created = answer.data ?? answer;
	const user = me.username ?? me.slug;
	if ( ! user || ! created.password ) {
		throw new Error( 'WordPress.com did not make an application password for this site.' );
	}
	const made = { user, password: created.password };
	await kvSet( key, made );
	return made;
}

interface ProxyAnswer {
	status: number;
	sessionId?: string;
	body: unknown;
}

async function proxy(
	token: string,
	siteId: number,
	payload: Record< string, unknown >
): Promise< ProxyAnswer > {
	const response = await fetch( '/site-mcp', {
		method: 'POST',
		redirect: 'error',
		headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
		body: JSON.stringify( { siteId, ...( await credentials( token, siteId ) ), ...payload } ),
	} );
	const answer = await response.json().catch( () => null );
	if ( ! response.ok || ! answer ) {
		throw new Error(
			answer?.error ?? `The site could not be reached (HTTP ${ response.status }).`
		);
	}
	return answer as ProxyAnswer;
}

// Calls the site's REST API as the signed-in user, through the same-origin route.
export async function siteRest< T = unknown >(
	token: string,
	siteId: number,
	method: string,
	path: string,
	body?: unknown
): Promise< T > {
	const { status, body: data } = await proxy( token, siteId, { kind: 'rest', method, path, body } );
	if ( status >= 400 ) {
		const message = ( data as { message?: string } | null )?.message;
		throw new Error( message ?? `The site answered ${ status } to ${ method } ${ path }.` );
	}
	return data as T;
}

export interface McpTool {
	name: string;
	title?: string;
	description?: string;
	inputSchema?: Record< string, unknown >;
	annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
}

export interface McpToolResult {
	content: { type: string; text?: string; data?: string; mimeType?: string }[];
	structuredContent?: Record< string, unknown >;
	isError?: boolean;
}

interface JsonRpcAnswer {
	result?: unknown;
	error?: { code: number; message: string };
}

/**
 * A connection to the site's own MCP server (the MCP Adapter's default server): the tools the
 * agent changes the site with in place of WP-CLI and its files.
 */
export class SiteMcp {
	private session: Promise< string | undefined > | undefined;
	private nextId = 1;

	constructor(
		private readonly token: () => string | undefined,
		readonly siteId: number,
		readonly url: string
	) {}

	private signedIn() {
		const token = this.token();
		if ( ! token ) {
			throw new Error( 'Log in to WordPress.com first.' );
		}
		return token;
	}

	private async send( message: Record< string, unknown >, sessionId?: string ) {
		return proxy( this.signedIn(), this.siteId, {
			kind: 'mcp',
			body: { jsonrpc: '2.0', ...message },
			sessionId,
			protocolVersion: PROTOCOL_VERSION,
		} );
	}

	private open(): Promise< string | undefined > {
		this.session ??= ( async () => {
			const answer = await this.send( {
				id: this.nextId++,
				method: 'initialize',
				params: {
					protocolVersion: PROTOCOL_VERSION,
					capabilities: {},
					clientInfo: CLIENT,
				},
			} );
			const { error } = ( answer.body ?? {} ) as JsonRpcAnswer;
			if ( answer.status >= 400 || error ) {
				throw new Error(
					error?.message ??
						`The site's MCP server did not start a session (HTTP ${ answer.status }). Is the MCP Adapter plugin active?`
				);
			}
			await this.send( { method: 'notifications/initialized' }, answer.sessionId );
			return answer.sessionId;
		} )().catch( ( error ) => {
			this.session = undefined;
			throw error;
		} );
		return this.session;
	}

	private async request< T >( method: string, params: Record< string, unknown > ): Promise< T > {
		for ( let attempt = 0; ; attempt++ ) {
			const sessionId = await this.open();
			const answer = await this.send( { id: this.nextId++, method, params }, sessionId );
			const { result, error } = ( answer.body ?? {} ) as JsonRpcAnswer;
			// A session the site forgot (it keeps them a day) is started again once.
			if ( error && attempt === 0 && /session/i.test( error.message ) ) {
				this.session = undefined;
				continue;
			}
			if ( error || answer.status >= 400 ) {
				throw new Error( error?.message ?? `The site's MCP server answered ${ answer.status }.` );
			}
			return result as T;
		}
	}

	async listTools(): Promise< McpTool[] > {
		const tools: McpTool[] = [];
		let cursor: string | undefined;
		do {
			const page = await this.request< { tools?: McpTool[]; nextCursor?: string } >(
				'tools/list',
				cursor ? { cursor } : {}
			);
			tools.push( ...( page.tools ?? [] ) );
			cursor = page.nextCursor;
		} while ( cursor );
		return tools;
	}

	callTool( name: string, args: Record< string, unknown > ): Promise< McpToolResult > {
		return this.request( 'tools/call', { name, arguments: args } );
	}

	// Runs one of the site's abilities through the adapter's execute tool, for the app's own steps.
	async executeAbility< T = unknown >(
		ability: string,
		parameters: Record< string, unknown >
	): Promise< T > {
		const result = await this.callTool( 'mcp-adapter-execute-ability', {
			ability_name: ability,
			parameters,
		} );
		const text = result.content.map( ( part ) => part.text ?? '' ).join( '' );
		if ( result.isError ) {
			throw new Error( text || `${ ability } failed on the site.` );
		}
		const data = result.structuredContent ?? JSON.parse( text || 'null' );
		// The adapter wraps an ability's output as `{ success, data }`.
		const wrapped = data as { success?: boolean; data?: T; error?: string } | null;
		if ( wrapped && typeof wrapped === 'object' && 'success' in wrapped ) {
			if ( ! wrapped.success ) {
				throw new Error( wrapped.error ?? `${ ability } failed on the site.` );
			}
			return wrapped.data as T;
		}
		return data as T;
	}

	// The route sends no DELETE: the site lets an idle session lapse.
	async close() {
		this.session = undefined;
	}
}
