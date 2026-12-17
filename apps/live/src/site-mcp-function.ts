// A same-origin route to one of the account's sites: the site's own MCP server and its REST API,
// signed in with an application password. A browser can't send MCP's transport headers, or read
// `Mcp-Session-Id`, across origins, and WordPress lets neither through CORS.
const api = 'https://public-api.wordpress.com';

const MCP_ROUTE = 'mcp/mcp-adapter-default-server';

class ProxyError extends Error {
	constructor(
		message: string,
		readonly status = 422
	) {
		super( message );
	}
}

function reply( body: object, status: number ) {
	return Response.json( body, { status, headers: { 'Cache-Control': 'no-store' } } );
}

// The site's address, as WordPress.com gives it to the account that signed in: the route reaches
// only a site that account can see.
async function siteUrl( authorization: string, siteId: number ) {
	const response = await fetch( `${ api }/rest/v1.1/sites/${ siteId }?fields=ID,URL`, {
		headers: { Authorization: authorization },
		redirect: 'manual',
	} );
	if ( ! response.ok ) {
		throw new ProxyError( 'WordPress.com could not confirm this site is yours.', 403 );
	}
	const { URL: url } = ( await response.json() ) as { URL?: string };
	if ( ! url?.startsWith( 'https://' ) ) {
		throw new ProxyError( 'This site has no secure address.' );
	}
	return url.replace( /\/+$/, '' );
}

// An SSE answer carries the JSON-RPC message in its `data:` lines.
function parseBody( text: string ): unknown {
	try {
		return JSON.parse( text );
	} catch {
		const data = text
			.split( '\n' )
			.filter( ( line ) => line.startsWith( 'data:' ) )
			.map( ( line ) => line.slice( 5 ).trim() )
			.join( '' );
		try {
			return data ? JSON.parse( data ) : null;
		} catch {
			return text.slice( 0, 2000 );
		}
	}
}

interface ProxyInput {
	siteId: number;
	// `mcp` posts a JSON-RPC message to the site's MCP server; `rest` calls `path` on its REST API.
	kind: 'mcp' | 'rest';
	user: string;
	password: string;
	method?: string;
	path?: string;
	body?: unknown;
	sessionId?: string;
	protocolVersion?: string;
}

function isInput( input: unknown ): input is ProxyInput {
	const value = input as Partial< ProxyInput > | null;
	return Boolean(
		value &&
			Number.isSafeInteger( value.siteId ) &&
			( value.siteId as number ) > 0 &&
			( value.kind === 'mcp' || value.kind === 'rest' ) &&
			typeof value.user === 'string' &&
			typeof value.password === 'string' &&
			( value.kind === 'mcp' ||
				( typeof value.path === 'string' &&
					/^[a-z0-9][\w\-./]*(\?[\w\-.=&%]*)?$/i.test( value.path ) ) ) &&
			( value.method === undefined || /^(GET|POST|PUT|PATCH|DELETE)$/.test( value.method ) )
	);
}

export async function POST( request: Request ) {
	const authorization = request.headers.get( 'Authorization' );
	if ( ! authorization?.startsWith( 'Bearer ' ) ) {
		return reply( { error: 'Sign in to WordPress.com.' }, 401 );
	}
	const input = await request.json().catch( () => null );
	if ( ! isInput( input ) ) {
		return reply( { error: 'Invalid request.' }, 400 );
	}
	try {
		const base = await siteUrl( authorization, input.siteId );
		const route = input.kind === 'mcp' ? MCP_ROUTE : input.path!;
		const [ path, query ] = route.split( '?' );
		const target = new URL( `${ base }/` );
		target.searchParams.set( 'rest_route', `/${ path }` );
		new URLSearchParams( query ?? '' ).forEach( ( value, key ) =>
			target.searchParams.set( key, value )
		);
		const headers: Record< string, string > = {
			Authorization: `Basic ${ btoa( `${ input.user }:${ input.password }` ) }`,
			'Content-Type': 'application/json',
			Accept: 'application/json, text/event-stream',
		};
		if ( input.sessionId ) {
			headers[ 'Mcp-Session-Id' ] = input.sessionId;
		}
		if ( input.protocolVersion ) {
			headers[ 'MCP-Protocol-Version' ] = input.protocolVersion;
		}
		const method = input.kind === 'mcp' ? 'POST' : input.method ?? 'GET';
		const response = await fetch( target, {
			method,
			redirect: 'manual',
			headers,
			body: method === 'GET' || input.body === undefined ? undefined : JSON.stringify( input.body ),
		} );
		return reply(
			{
				status: response.status,
				sessionId: response.headers.get( 'Mcp-Session-Id' ) ?? undefined,
				body: parseBody( await response.text() ),
			},
			200
		);
	} catch ( error ) {
		return error instanceof ProxyError
			? reply( { error: error.message }, error.status )
			: reply( { error: 'Could not reach the site.' }, 502 );
	}
}
