import { wpcomClient } from '@studio/providers/wpcom/browser';
import { markMcpSite, markStarterDone, siteRest, SiteMcp } from './site-mcp';
import { STARTER_SNIPPET, STARTER_SNIPPET_NAME } from './starter-snippet';

/**
 * The shape a new site starts in: the plugins that let an agent change it through MCP alone, a
 * theme, and starter content. The app applies it to a fresh preview with WordPress.com's REST API
 * and the site's own, with no SSH and no WP-CLI.
 */
export interface Starter {
	// WordPress.org plugins, installed and activated in this order.
	plugins: string[];
	// The theme's WordPress.com slug, when the user picks none.
	theme: string;
	tagline: string;
	// Pages, the first of them the front page. `content` is block markup.
	pages: { title: string; content: string }[];
}

export const DEFAULT_STARTER: Starter = {
	// The MCP Adapter serves the site's abilities over MCP; the AI plugin adds abilities to read the
	// site's content and settings; Code Snippets keeps the code the agent adds, as files would.
	plugins: [ 'mcp-adapter', 'ai', 'code-snippets' ],
	theme: 'twentytwentyfive',
	tagline: 'A site made with WordPress Studio',
	pages: [
		{
			title: 'Home',
			content: `<!-- wp:cover {"dimRatio":20,"minHeight":60,"minHeightUnit":"vh","align":"full"} -->
<div class="wp-block-cover alignfull" style="min-height:60vh"><span aria-hidden="true" class="wp-block-cover__background has-background-dim-20 has-background-dim"></span><div class="wp-block-cover__inner-container"><!-- wp:heading {"textAlign":"center","level":1} -->
<h1 class="wp-block-heading has-text-align-center">Welcome</h1>
<!-- /wp:heading -->

<!-- wp:paragraph {"align":"center"} -->
<p class="has-text-align-center">Tell WordPress Studio what this site is for, and it will take it from here.</p>
<!-- /wp:paragraph --></div></div>
<!-- /wp:cover -->`,
		},
		{
			title: 'About',
			content: `<!-- wp:paragraph -->
<p>Who is behind this site, and why it exists.</p>
<!-- /wp:paragraph -->`,
		},
		{
			title: 'Contact',
			content: `<!-- wp:paragraph -->
<p>How to get in touch.</p>
<!-- /wp:paragraph -->`,
		},
	],
};

const PLUGIN_ATTEMPTS = 20;
const PAUSE_MS = 6000;

const pause = ( ms: number ) => new Promise( ( resolve ) => setTimeout( resolve, ms ) );

// WordPress.com is still setting a new site up for a minute or so, which fails a call now and then.
async function retry< T >( attempts: number, run: () => Promise< T > ): Promise< T > {
	for ( let attempt = 1; ; attempt++ ) {
		try {
			return await run();
		} catch ( error ) {
			if ( attempt >= attempts ) {
				throw error;
			}
			await pause( PAUSE_MS );
		}
	}
}

// Installs and activates a WordPress.org plugin through WordPress.com, which manages the site's
// plugins as it does for a site with hosting features.
async function installPlugin( token: string, siteId: number, slug: string ) {
	const request = wpcomClient( token ).req;
	const installed = ( await request
		.post( { path: `/sites/${ siteId }/plugins/${ slug }/install`, apiVersion: '1.2' } )
		.catch( async ( error: { error?: string } ) => {
			// Already there: find it to activate it.
			if ( error?.error !== 'plugin_already_installed' ) {
				throw error;
			}
			const { plugins } = ( await request.get( {
				path: `/sites/${ siteId }/plugins`,
				apiVersion: '1.2',
			} ) ) as { plugins: { id: string; slug: string }[] };
			return plugins.find( ( plugin ) => plugin.slug === slug );
		} ) ) as { id?: string; active?: boolean } | undefined;
	if ( ! installed?.id ) {
		throw new Error( `WordPress.com did not install ${ slug }.` );
	}
	if ( ! installed.active ) {
		await request.post(
			{
				path: `/sites/${ siteId }/plugins/${ encodeURIComponent( installed.id ) }`,
				apiVersion: '1.2',
			},
			{},
			{ active: true }
		);
	}
}

const READY_ATTEMPTS = 60;

/**
 * Waits until WordPress.com manages the new site's plugins. For several minutes after a preview is
 * made, WordPress.com refuses to list or install them (`unauthorized`), and then lists none while
 * the site's server is still set up: a site is ready once it lists the plugins it comes with.
 */
async function waitForPlugins( token: string, siteId: number ) {
	const request = wpcomClient( token ).req;
	await retry( READY_ATTEMPTS, async () => {
		const { plugins } = ( await request.get( {
			path: `/sites/${ siteId }/plugins`,
			apiVersion: '1.2',
		} ) ) as { plugins?: unknown[] };
		if ( ! plugins?.length ) {
			throw new Error( 'WordPress.com is still setting this site up. Try again in a few minutes.' );
		}
	} );
}

// Installs and activates a WordPress.org plugin with the site's own REST API.
async function installPluginOnSite( token: string, siteId: number, slug: string ) {
	const plugins = await siteRest< { plugin: string; status: string }[] >(
		token,
		siteId,
		'GET',
		'wp/v2/plugins'
	);
	const installed = plugins.find( ( plugin ) => plugin.plugin.split( '/' )[ 0 ] === slug );
	if ( ! installed ) {
		await siteRest( token, siteId, 'POST', 'wp/v2/plugins', { slug, status: 'active' } );
	} else if ( installed.status !== 'active' ) {
		await siteRest( token, siteId, 'POST', `wp/v2/plugins/${ installed.plugin }`, {
			status: 'active',
		} );
	}
}

// Puts the app's snippet on the site, through Code Snippets' REST API, or brings it up to date.
async function installSnippet( token: string, siteId: number ) {
	const snippets = await siteRest< { id: number; name: string }[] >(
		token,
		siteId,
		'GET',
		'code-snippets/v1/snippets'
	);
	const existing = snippets.find( ( snippet ) => snippet.name === STARTER_SNIPPET_NAME );
	const body = {
		name: STARTER_SNIPPET_NAME,
		desc: 'What WordPress Studio changes this site with, over MCP. Removing it disconnects WordPress Studio.',
		code: STARTER_SNIPPET,
		scope: 'global',
		active: true,
	};
	const saved = await siteRest< { id: number; active?: boolean } >(
		token,
		siteId,
		'POST',
		existing ? `code-snippets/v1/snippets/${ existing.id }` : 'code-snippets/v1/snippets',
		body
	);
	if ( ! saved.active ) {
		await siteRest( token, siteId, 'POST', `code-snippets/v1/snippets/${ saved.id }/activate` );
	}
}

interface RestAnswer< T > {
	status: number;
	data: T;
}

// The starter's content, through the site's MCP server like any change the agent makes.
async function applyContent( mcp: SiteMcp, starter: Starter, name: string ) {
	const rest = async < T >( method: string, path: string, body?: Record< string, unknown > ) => {
		const answer = await mcp.executeAbility< RestAnswer< T > >( 'studio/rest-request', {
			method,
			path,
			...( body ? { body } : {} ),
		} );
		if ( answer.status >= 400 ) {
			throw new Error(
				( answer.data as { message?: string } )?.message ?? `${ method } ${ path } failed.`
			);
		}
		return answer.data;
	};
	const pages = [];
	for ( const page of starter.pages ) {
		pages.push(
			await rest< { id: number } >( 'POST', '/wp/v2/pages', {
				title: page.title,
				content: page.content,
				status: 'publish',
			} )
		);
	}
	await rest( 'POST', '/wp/v2/settings', {
		title: name,
		description: starter.tagline,
		...( pages[ 0 ] ? { show_on_front: 'page', page_on_front: pages[ 0 ].id } : {} ),
	} );
}

export type StarterStep = 'plugins' | 'connect' | 'content';

/**
 * Shapes a preview that was just made into the starter: its plugins, the app's snippet, and the
 * starter content. The theme is switched by the caller, through WordPress.com's MCP. From here on
 * the app and the agent reach the site through its own MCP server.
 */
export async function applyStarter(
	token: string,
	site: { id: number; url: string },
	name: string,
	{
		starter = DEFAULT_STARTER,
		onStep,
	}: { starter?: Starter; onStep?: ( step: StarterStep ) => void } = {}
): Promise< void > {
	await markMcpSite( site.id );
	onStep?.( 'plugins' );
	await waitForPlugins( token, site.id );
	for ( const plugin of starter.plugins ) {
		// WordPress.com's install fails while a new site is still being set up; the site's own REST
		// API installs from WordPress.org too, and is tried in turn.
		let attempt = 0;
		await retry( PLUGIN_ATTEMPTS, () =>
			( attempt++ % 2
				? installPluginOnSite( token, site.id, plugin )
				: installPlugin( token, site.id, plugin )
			).catch( ( error: { message?: string; error?: string } ) => {
				throw new Error(
					`Installing the ${ plugin } plugin failed: ${ error?.message ?? error?.error ?? error }`
				);
			} )
		);
	}
	onStep?.( 'connect' );
	await retry( 3, () => installSnippet( token, site.id ) );
	const mcp = new SiteMcp( () => token, site.id, site.url );
	// The adapter lists Studio's abilities once the snippet runs.
	await retry( 5, async () => {
		const tools = await mcp.listTools();
		if ( ! tools.some( ( tool ) => tool.name === 'mcp-adapter-execute-ability' ) ) {
			throw new Error( 'The site’s MCP server has no execute tool.' );
		}
	} );
	onStep?.( 'content' );
	await applyContent( mcp, starter, name );
	await mcp.close();
	await markStarterDone( site.id );
}

/**
 * The address that signs the app at `origin` in to a starter site, once and within two minutes:
 * the snippet makes the token, which WP-CLI makes on a site the app reaches over SSH.
 */
export async function starterSignInUrl(
	token: string,
	siteId: number,
	origin: string
): Promise< string > {
	const { url } = await siteRest< { url: string } >(
		token,
		siteId,
		'POST',
		'wp-abilities/v1/abilities/studio/preview-sign-in/run',
		{ input: { origin } }
	);
	return url;
}
