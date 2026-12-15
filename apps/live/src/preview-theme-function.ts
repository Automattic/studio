// The browser cannot send MCP's required transport headers across origins.
// Only these theme operations are available on this same-origin route.
const api = 'https://public-api.wordpress.com';
const revision = '2026-07-28';

class SetupError extends Error {}

async function call(
	authorization: string,
	name: 'wpcom-get-themes' | 'wpcom-switch-theme' | 'wpcom-theme-active',
	args: Record< string, unknown >
) {
	const response = await fetch( api + '/wpcom/v2/mcp/v3', {
		method: 'POST',
		redirect: 'manual',
		headers: {
			Authorization: authorization,
			'Content-Type': 'application/json',
			Accept: 'application/json, text/event-stream',
			'Mcp-Protocol-Version': revision,
			'Mcp-Method': 'tools/call',
			'Mcp-Name': name,
		},
		body: JSON.stringify( {
			jsonrpc: '2.0',
			id: 1,
			method: 'tools/call',
			params: {
				name,
				arguments: args,
				_meta: {
					'io.modelcontextprotocol/protocolVersion': revision,
					'io.modelcontextprotocol/clientCapabilities': {},
					'io.modelcontextprotocol/clientInfo': { name: 'wordpress-studio', version: '1.0.0' },
				},
			},
		} ),
	} );
	const { result, error } = await response.json();
	if ( ! response.ok || error || result?.isError || ! result?.structuredContent ) {
		const reason = result?.isError ? result.content?.[ 0 ]?.text : error?.message;
		throw new SetupError(
			typeof reason === 'string'
				? reason.slice( 0, 400 )
				: `WordPress.com MCP could not run ${ name } (HTTP ${ response.status }).`
		);
	}
	return result.structuredContent;
}

function reply( body: object, status: number ) {
	return Response.json( body, { status, headers: { 'Cache-Control': 'no-store' } } );
}

export async function POST( request: Request ) {
	const authorization = request.headers.get( 'Authorization' );
	if ( ! authorization?.startsWith( 'Bearer ' ) )
		return reply( { error: 'Sign in to WordPress.com.' }, 401 );
	const input = await request.json().catch( () => null );
	const { siteId, slug, originId } = input ?? {};
	if (
		! Number.isSafeInteger( siteId ) ||
		siteId <= 0 ||
		typeof slug !== 'string' ||
		! /^[a-z0-9][a-z0-9-]{0,99}$/.test( slug ) ||
		typeof originId !== 'string' ||
		! /^cloud:[a-f0-9-]{36}$/.test( originId )
	) {
		return reply( { error: 'Invalid preview or theme.' }, 400 );
	}
	try {
		const pending = await fetch( api + '/wpcom/v2/wow-funnel/pending', {
			headers: { Authorization: authorization },
			redirect: 'manual',
		} );
		if ( ! pending.ok )
			throw new SetupError(
				`WordPress.com could not check your previews (HTTP ${ pending.status }).`
			);
		const { preview_sites } = await pending.json();
		if (
			! preview_sites?.some(
				( site: { blog_id: number; origin_id: string } ) =>
					site.blog_id === siteId && site.origin_id === originId
			)
		) {
			return reply(
				{ error: 'WordPress.com could not confirm this preview belongs to your account.' },
				403
			);
		}
		const wpcom_site = String( siteId );
		const { themes } = await call( authorization, 'wpcom-get-themes', {
			wpcom_site,
			search: slug.replaceAll( '-', ' ' ),
			limit: 50,
		} );
		const theme = themes?.find( ( item: { slug: string } ) =>
			[ slug, 'pub/' + slug, 'premium/' + slug ].includes( item.slug )
		);
		if ( ! theme || theme.requires_purchase || theme.simple_sites_only )
			throw new SetupError( 'This theme is unavailable for this preview.' );
		await call( authorization, 'wpcom-switch-theme', { wpcom_site, theme_slug: theme.slug } );
		const { data } = await call( authorization, 'wpcom-theme-active', {
			wpcom_site,
			status: [ 'active' ],
		} );
		if ( ! [ slug, theme.slug ].includes( data?.[ 0 ]?.stylesheet ) )
			throw new SetupError( 'WordPress.com did not confirm the requested theme is active.' );
		return reply( { active: slug }, 200 );
	} catch ( error ) {
		return reply(
			{ error: error instanceof SetupError ? error.message : 'Could not reach WordPress.com MCP.' },
			422
		);
	}
}
