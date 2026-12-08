/**
 * A copy of the content of each post WordPress renders, as a file in Studio's
 * workspace for the site, outside the site's folder so it never travels with
 * the site: <config>/workspace/<site id>/<post type>/<ID>.html.
 *
 * A change to a copy, by any tool or script, is saved to its post as an
 * administrator's save in the editor saves it (savePosts() in
 * site-markup.ts), which then checks it as it checks any saved post. A
 * change to a post, in the editor or by any route, rewrites its copy. When a
 * copy and its post both changed, the post stands: the copy is rewritten from
 * it, and the copy's change is kept in <ID>.unsaved.html.
 *
 * The active block theme's Global Styles (the wp_global_styles post WordPress
 * merges over its theme.json) are copied as wp_global_styles/<theme>.json,
 * holding what the Site Editor starts them with when none are saved yet, and
 * saved as the Site Editor saves them (saveGlobalStyles() in global-styles.ts).
 *
 * A new file in the page or post folder named for a slug, not an ID, is
 * published as a new post of that type with that slug, titled after it
 * (createPost() in site-markup.ts), and becomes its copy.
 *
 * A post whose content a call left empty, as a shell pipeline whose edit
 * failed leaves it when it saves what the edit printed, keeps the content its
 * copy held in <ID>.previous.html, and Studio says so.
 */
import { createHash } from 'crypto';
import { existsSync, mkdirSync, realpathSync } from 'fs';
import { readFile, readdir, rename, rm, writeFile } from 'fs/promises';
import path from 'path';
import { getConfigDirectory } from '@studio/common/lib/well-known-paths';
import {
	GLOBAL_STYLES,
	describeSavedGlobalStyles,
	saveResolvedGlobalStyles,
	stateResolvedStyles,
	themeGlobalStyles,
} from '@studio/agent/node/global-styles';
import { convertLooseHtml } from '@studio/agent/node/html-to-blocks';
import { readWordPressSite } from '@studio/agent/node/site-database';
import {
	POST_VERSION,
	RENDERED,
	RENDERED_TYPES,
	createPost,
	savePosts,
} from '@studio/agent/node/site-markup';
import { activeIsBlockTheme, activeThemes } from '@studio/agent/node/themes';
import { boundedLines } from '@studio/agent/node/bounded-list';
import type { ChangeReport, SiteChangeSource, Versions } from '@studio/agent/node/site-changes';
import type { WordPressSite } from '@studio/agent/node/site-database';
import type { HostSite, StudioAgentHost } from '@studio/agent/node/host';

const MANIFEST = '.copies.json';

// Each copy's post version and content hash when Studio last wrote or saved it.
type Manifest = Record< string, { type: string; post: string; file: string } >;

interface Post {
	// The post's ID; for Global Styles, the theme they are saved for.
	id: number | string;
	type: string;
	version: string;
	// Global Styles' post, once one is saved.
	post?: number;
}

export function workspaceRoot(): string {
	return path.join( getConfigDirectory(), 'workspace' );
}

export const workspaceOfSite = ( siteId: string ) => path.join( workspaceRoot(), siteId );

export async function workspaceOf(
	host: StudioAgentHost,
	sitePath: string
): Promise< string | undefined > {
	const site = await host.sites.findByFolder( sitePath );
	return site?.id ? workspaceOfSite( site.id ) : undefined;
}

/** The ID of the site whose workspace holds `file`, if one does. */
export function siteIdOfCopy( file: string ): string | undefined {
	const relative = path.relative( workspaceRoot(), path.resolve( file ) );
	const [ id ] = relative.split( path.sep );
	return id && ! relative.startsWith( '..' ) && ! path.isAbsolute( relative ) ? id : undefined;
}

// The types of post a new file in their folder publishes one of.
const NEW_TYPES = [ 'page', 'post' ];

// The slug a new file's name gives its post: a name with no other dot, not a
// number, as a copy's ID is.
const slugOf = ( name: string ) => {
	const slug = name.match( /^([^.]+)\.html$/ )?.[ 1 ];
	return slug && ! /^\d+$/.test( slug ) ? slug : undefined;
};

// A path through the deepest folder of it that exists, as /var and
// /private/var on macOS are one folder, whether or not the file exists yet.
const realPathOf = ( file: string ): string => {
	const resolved = path.resolve( file );
	try {
		return realpathSync( resolved );
	} catch {
		const folder = path.dirname( resolved );
		return folder === resolved
			? resolved
			: path.join( realPathOf( folder ), path.basename( resolved ) );
	}
};

// A title from a slug: its words, each capitalized.
const titleOf = ( slug: string ) =>
	slug
		.split( /[-_\s]+/ )
		.filter( Boolean )
		.map( ( word ) => word[ 0 ].toUpperCase() + word.slice( 1 ) )
		.join( ' ' );

export const hash = ( content: string ) => createHash( 'sha1' ).update( content ).digest( 'hex' );
const EMPTY = hash( '' );
const previousOf = ( file: string ) => file.replace( /(\.\w+)$/, '.previous$1' );
export const unsavedOf = ( file: string ) => file.replace( /(\.\w+)$/, '.unsaved$1' );

const copyOf = ( workspace: string, post: Pick< Post, 'id' | 'type' > ) =>
	path.join(
		workspace,
		post.type,
		`${ post.id }.${ post.type === GLOBAL_STYLES ? 'json' : 'html' }`
	);

// The content WordPress gives a theme's Global Styles post when it makes one
// (WP_Theme_JSON_Resolver::get_user_data_from_wp_global_styles()).
const NO_GLOBAL_STYLES = '{"version": 3, "isGlobalStylesUserThemeJSON": true }';

function readPosts( site: WordPressSite ): Post[] {
	const posts = site.query< Post >(
		`SELECT ID AS id, post_type AS type, ${ POST_VERSION } AS version
		FROM ${ site.prefix }posts WHERE ${ RENDERED }`,
		...RENDERED_TYPES
	);
	const styles = globalStyles( site );
	return styles ? [ ...posts, styles ] : posts;
}

// The active block theme's Global Styles, as WordPress reads them.
function globalStyles( site: WordPressSite ): Post | undefined {
	const [ theme ] = activeThemes( site );
	if ( ! theme || ! activeIsBlockTheme( site ) ) {
		return undefined;
	}
	const saved = themeGlobalStyles( site, theme );
	return {
		id: theme,
		type: GLOBAL_STYLES,
		version: saved ? `${ saved.modified } ${ hash( saved.content ) }` : 'none',
		post: saved?.id,
	};
}

// Saves the copy of the active theme's Global Styles, making the theme's post
// first when it has none (WP_Theme_JSON_Resolver::get_user_global_styles_post_id()),
// and returns what WordPress then resolves the site's styles to.
async function saveStylesCopy( host: StudioAgentHost, site: HostSite, file: string ) {
	const saved = await saveResolvedGlobalStyles(
		host,
		site,
		'WP_Theme_JSON_Resolver::get_user_global_styles_post_id()',
		`json_decode( (string) file_get_contents( ${ JSON.stringify( file ) } ), true )`
	);
	if ( saved.refused ) {
		throw new Error( saved.refused );
	}
	return describeSavedGlobalStyles( saved );
}

function readContent( site: WordPressSite, post: Post | undefined ): string {
	if ( post?.type === GLOBAL_STYLES && ! post.post ) {
		return NO_GLOBAL_STYLES;
	}
	const id = post?.post ?? post?.id;
	if ( id === undefined ) {
		return '';
	}
	return (
		site.query< { content: string } >(
			`SELECT post_content AS content FROM ${ site.prefix }posts WHERE ID = ?`,
			id
		)[ 0 ]?.content ?? ''
	);
}

async function readManifest( workspace: string ): Promise< Manifest > {
	return JSON.parse(
		await readFile( path.join( workspace, MANIFEST ), 'utf8' ).catch( () => '{}' )
	);
}

// Written only when it changed, so a read that changes nothing leaves the
// workspace as it was (site-fingerprint.ts).
async function writeManifest( workspace: string, manifest: Manifest ): Promise< void > {
	const file = path.join( workspace, MANIFEST );
	const text = JSON.stringify( manifest );
	if ( ( await readFile( file, 'utf8' ).catch( () => undefined ) ) !== text ) {
		await writeFile( file, text, 'utf8' );
	}
}

async function writeCopy( file: string, content: string ): Promise< void > {
	mkdirSync( path.dirname( file ), { recursive: true } );
	await writeFile( file, content, 'utf8' );
}

export async function readCopy( file: string ): Promise< string | undefined > {
	return readFile( file, 'utf8' ).catch( () => undefined );
}

/**
 * The workspace folder of the site at `sitePath`, which Studio fills with its
 * posts' copies from the next check on. Undefined for a folder Studio doesn't
 * manage.
 */
async function openWorkspace(
	host: StudioAgentHost,
	sitePath: string
): Promise< string | undefined > {
	const workspace = await workspaceOf( host, sitePath );
	if ( workspace ) {
		mkdirSync( workspace, { recursive: true } );
	}
	return workspace;
}

// Stated, and the workspace opened, for a site with posts to copy.
export async function postCopiesFact(
	site: WordPressSite,
	host: StudioAgentHost
): Promise< string | undefined > {
	if ( ! readPosts( site ).length ) {
		return undefined;
	}
	const workspace = await openWorkspace( host, site.root );
	return workspace
		? `Post content, as WordPress saves it, is in ${ workspace }/: <post type>/<ID>.html for ${ RENDERED_TYPES.join(
				', '
		  ) }, and ${ GLOBAL_STYLES }/<theme>.json for the active block theme's Global Styles, which WordPress merges over its theme.json. Studio saves a change to one to its post as the editor saves it (wp_update_post(), or PUT /wp/v2/global-styles for Global Styles), and rewrites it when the post changes. A new file there named for a slug, such as page/about-us.html, is published as a new page with that slug and titled after it. The site's title, tagline and homepage are in settings.json there (blogname, blogdescription, show_on_front, page_on_front, page_for_posts), which Studio saves as Settings saves them (update_option()); a page there is named by its ID or its slug.`
		: undefined;
}

const PAGES_INDEX = 'pages.tsv';

// A page's address on the site, as get_permalink() builds it before plugins
// filter it (_get_page_link() in wp-includes/link-template.php): the homepage
// Reading picks at the site's root; with pretty permalinks, a page anyone or an
// administrator can view at its slug under its parents' (get_page_uri()), with
// a trailing slash when the structure ends in one; any other at ?page_id.
function pageAddresses( site: WordPressSite ): string[][] {
	const pages = site.query< {
		id: number;
		parent: number;
		slug: string;
		status: string;
		title: string;
	} >(
		`SELECT ID AS id, post_parent AS parent, post_name AS slug, post_status AS status, post_title AS title
		FROM ${ site.prefix }posts WHERE post_type = 'page' AND post_status NOT IN ('auto-draft', 'inherit', 'trash')
		ORDER BY ID`
	);
	const byId = new Map( pages.map( ( page ) => [ page.id, page ] ) );
	const structure = String( site.option( 'permalink_structure' ) ?? '' );
	const front =
		site.option( 'show_on_front' ) === 'page' ? Number( site.option( 'page_on_front' ) ) : 0;
	const uri = ( page: ( typeof pages )[ number ] ): string => {
		const parent = byId.get( page.parent );
		return parent?.slug ? `${ uri( parent ) }/${ page.slug }` : page.slug;
	};
	const address = ( page: ( typeof pages )[ number ] ) => {
		if ( page.id === front ) {
			return '/';
		}
		if ( ! structure || ! [ 'publish', 'private' ].includes( page.status ) ) {
			return `/?page_id=${ page.id }`;
		}
		return `/${ uri( page ) }${ structure.endsWith( '/' ) ? '/' : '' }`;
	};
	return pages.map( ( page ) => [
		String( page.id ),
		page.status,
		page.slug,
		address( page ),
		page.title.replace( /\s+/g, ' ' ),
	] );
}

// Each page WordPress gave a numbered slug because another page or an
// attachment under its parent held the one asked for: wp_unique_post_slug()
// (wp-includes/post.php) checks a page's slug against both, and suffixes -2,
// -3 and so on until one is free, so a link to the slug asked for misses it.
// Enough to show how WordPress numbers a slug that is taken.
const MAX_TAKEN_SLUGS = 5;

function takenPageSlugs( site: WordPressSite ): string[] {
	const lines = site
		.query< { id: number; slug: string; holder: number; type: string; taken: string } >(
			`SELECT page.ID AS id, page.post_name AS slug, holder.ID AS holder, holder.post_type AS type, holder.post_name AS taken
			FROM ${ site.prefix }posts page JOIN ${ site.prefix }posts holder
			ON holder.ID != page.ID AND holder.post_parent = page.post_parent
			AND holder.post_type IN ('page', 'attachment') AND holder.post_name != ''
			AND page.post_name LIKE holder.post_name || '-%'
			WHERE page.post_type = 'page' AND page.post_status NOT IN ('auto-draft', 'inherit', 'trash')
			ORDER BY page.ID`
		)
		.filter( ( { slug, taken } ) => /^\d+$/.test( slug.slice( taken.length + 1 ) ) )
		.map(
			( { id, slug, holder, type, taken } ) =>
				`Page ${ id } has the slug ${ slug }, not ${ taken }, as ${ type } ${ holder } holds ${ taken }: WordPress gives a page and the pages and attachments under its parent one set of slugs (wp_unique_post_slug() in wp-includes/post.php).`
		);
	return boundedLines( lines, MAX_TAKEN_SLUGS );
}

// The most pages the fact lists itself; a site with more has them in the index.
const MAX_LISTED_PAGES = 12;

/**
 * Site fact: the site's pages, each one's ID, status, slug, address and title,
 * with the index Studio keeps of them in its workspace, which alone lists them
 * past {@link MAX_LISTED_PAGES}. Listed, they are what an agent otherwise
 * looks up with `wp post list` after each page it publishes.
 */
export async function pagesFact(
	site: WordPressSite,
	host: StudioAgentHost
): Promise< string[] | undefined > {
	const pages = pageAddresses( site );
	const workspace = pages.length ? await openWorkspace( host, site.root ) : undefined;
	if ( ! workspace ) {
		return undefined;
	}
	const index = path.join( workspace, PAGES_INDEX );
	const content = [ [ 'ID', 'status', 'slug', 'address', 'title' ], ...pages ]
		.map( ( row ) => row.join( '\t' ) )
		.join( '\n' );
	if ( ( await readCopy( index ) ) !== `${ content }\n` ) {
		await writeFile( index, `${ content }\n`, 'utf8' );
	}
	const listed =
		pages.length <= MAX_LISTED_PAGES
			? [
					`Pages: ${ pages.length }, by ID, status, slug, address on the site and title (also in ${ index }):`,
					...pages.map( ( row ) => `  ${ row.join( ' ' ) }` ),
			  ]
			: [
					`Pages: ${ pages.length }; each one's ID, status, slug, address on the site and title are in ${ index }, one per line.`,
			  ];
	return [ ...listed, ...takenPageSlugs( site ) ];
}

/**
 * Converts the HTML that no block holds in a post's copy to blocks before it is
 * saved, writing the converted content to the copy (convertLooseHtml()).
 * Returns the copy's new hash, when it changed, and what to report.
 */
async function convertCopy(
	host: StudioAgentHost,
	site: HostSite,
	file: string
): Promise< { hash?: string; notes: { summary?: string; problems: string[] } } > {
	const content = ( await readCopy( file ) ) ?? '';
	const converted = await convertLooseHtml( host, site, content, file );
	if ( ! converted ) {
		return { notes: { problems: [] } };
	}
	if ( converted.content === undefined ) {
		return { notes: { problems: [ converted.note ] } };
	}
	await writeCopy( file, converted.content );
	return {
		hash: hash( converted.content ),
		notes: {
			summary: `${ converted.note }\n${ file } now holds the blocks: read it before editing it.`,
			problems: [],
		},
	};
}

export const postCopies: SiteChangeSource = {
	name: 'post copies',
	saves: true,
	// A new file named for a slug in a workspace's page or post folder, which
	// the check publishes and moves to the new post's copy.
	rewritesWrite( file ) {
		const relative = path.relative( realPathOf( workspaceRoot() ), realPathOf( file ) );
		const [ siteId, type, name, ...deeper ] = relative.split( path.sep );
		return (
			! path.isAbsolute( relative ) &&
			siteId !== '..' &&
			! deeper.length &&
			NEW_TYPES.includes( type ) &&
			Boolean( name && slugOf( name ) )
		);
	},
	// Writes the copy of each post that has none, or whose post changed while
	// the copy did not, and returns each post's version and its copy's hash.
	async folders( sitePath, host ) {
		const workspace = await workspaceOf( host, sitePath );
		return workspace ? [ workspace ] : [];
	},
	async read( sitePath, _last, host ) {
		const workspace = await workspaceOf( host, sitePath );
		if ( ! workspace || ! existsSync( workspace ) ) {
			return {};
		}
		const manifest = await readManifest( workspace );
		const versions: Versions = {};
		await readWordPressSite( sitePath, async ( site ) => {
			const posts = readPosts( site );
			const kept = new Set( posts.map( ( post ) => String( post.id ) ) );
			// A post deleted or trashed takes its copy with it.
			for ( const [ id, { type } ] of Object.entries( manifest ) ) {
				if ( ! kept.has( id ) ) {
					await rm( copyOf( workspace, { id, type } ), { force: true } );
					delete manifest[ id ];
				}
			}
			for ( const post of posts ) {
				const file = copyOf( workspace, post );
				const copy = await readCopy( file );
				const last = manifest[ post.id ];
				const untouched = copy !== undefined && last && hash( copy ) === last.file;
				if ( copy === undefined || ! last || ( untouched && last.post !== post.version ) ) {
					const content = readContent( site, post );
					if ( copy?.trim() && ! content ) {
						await writeFile( previousOf( file ), copy, 'utf8' );
					}
					await writeCopy( file, content );
					manifest[ post.id ] = { type: post.type, post: post.version, file: hash( content ) };
					versions[ post.id ] = `${ post.type } ${ post.version } ${ hash( content ) }`;
					continue;
				}
				versions[ post.id ] = `${ post.type } ${ post.version } ${ hash( copy ) }`;
			}
		} );
		for ( const type of NEW_TYPES ) {
			for ( const name of await readdir( path.join( workspace, type ) ).catch( () => [] ) ) {
				if ( slugOf( name ) ) {
					const content = await readCopy( path.join( workspace, type, name ) );
					versions[ `${ type }/${ name }` ] = `new ${ hash( content ?? '' ) }`;
				}
			}
		}
		await writeManifest( workspace, manifest );
		return versions;
	},
	// Saves each copy changed since Studio wrote it to its post, unless the
	// post changed too.
	async check( site, before, after, host ) {
		const workspace = workspaceOfSite( site.id );
		if ( ! existsSync( workspace ) ) {
			return { reports: [] };
		}
		const manifest = await readManifest( workspace );
		const reports: ChangeReport[] = [];
		const next: Versions = { ...after };
		for ( const [ key, version ] of Object.entries( after ) ) {
			// A new file, unless it is as it was when Studio last could not publish it.
			if ( ! key.includes( '/' ) || before[ key ] === version ) {
				continue;
			}
			const [ type, name ] = key.split( '/' );
			const file = path.join( workspace, key );
			const slug = slugOf( name )!;
			try {
				const converted = await convertCopy( host, site, file );
				const { id, link } = await createPost( host, site, {
					type,
					slug,
					title: titleOf( slug ),
					file,
				} );
				const copy = copyOf( workspace, { id, type } );
				const post = await readWordPressSite( site.path, ( wp ) => {
					const made = readPosts( wp ).find( ( each ) => each.id === id );
					return { version: made?.version ?? '', content: readContent( wp, made ) };
				} );
				await writeCopy( copy, post.content );
				await rm( file, { force: true } );
				manifest[ id ] = { type, post: post.version, file: hash( post.content ) };
				delete next[ key ];
				next[ id ] = `${ type } ${ post.version } ${ hash( post.content ) }`;
				const { pathname, search } = new URL( link, 'http://localhost' );
				reports.push( {
					key: `new ${ key }`,
					post: String( id ),
					summary: [
						`Studio created ${ type } ${ id } "${ titleOf(
							slug
						) }" (${ pathname }${ search }) from ${ file }; its content is now in ${ copy }.`,
						converted.notes.summary,
					]
						.filter( Boolean )
						.join( ' ' ),
					problem: converted.notes.problems.join( '\n' ) || undefined,
				} );
			} catch ( error ) {
				reports.push( {
					key: `new ${ key }`,
					problem: `Studio could not publish ${ file } as a new ${ type }: ${
						error instanceof Error ? error.message : String( error )
					}`,
				} );
			}
		}
		for ( const [ id, version ] of Object.entries( after ) ) {
			if ( id.includes( '/' ) ) {
				continue;
			}
			const [ type, ...rest ] = version.split( ' ' );
			const copyHash = rest.pop();
			const postVersion = rest.join( ' ' );
			const last = manifest[ id ];
			const file = copyOf( workspace, { id, type } );
			const label = `${ site.name } ${ type } ${ id }`;
			const was = before[ id ]?.split( ' ' ).pop();
			// A post this call made or changed in WordPress, not through its copy:
			// before it, the copies were read (so a new post's absence is known).
			const changed = was ? was !== copyHash : Object.keys( before ).length > 0;
			if ( changed && type !== GLOBAL_STYLES ) {
				const previous = previousOf( file );
				const kept = copyHash === EMPTY ? await readCopy( previous ) : undefined;
				reports.push( {
					key: `content ${ id }`,
					post: id,
					summary:
						last?.file === copyHash
							? `${ label }'s content is in ${ file }; Studio saves an edit there to the post.`
							: undefined,
					problem: kept
						? `${ label } is now empty: this call replaced its ${ kept.length } characters of content with none. Studio kept what it held in ${ previous }.`
						: undefined,
				} );
			}
			if ( ! last || last.file === copyHash ) {
				continue;
			}
			if ( last.post !== postVersion ) {
				const unsaved = unsavedOf( file );
				await rename( file, unsaved );
				const content = await readWordPressSite( site.path, ( wp ) =>
					readContent(
						wp,
						readPosts( wp ).find( ( post ) => String( post.id ) === id )
					)
				);
				await writeCopy( file, content );
				manifest[ id ] = { type, post: postVersion, file: hash( content ) };
				next[ id ] = `${ type } ${ postVersion } ${ hash( content ) }`;
				reports.push( {
					key: `copy ${ id }`,
					post: id,
					problem: `${ label } changed in WordPress after Studio wrote ${ file }, so Studio kept the post: ${ file } now holds it, and the copy's change is in ${ unsaved }.`,
				} );
				continue;
			}
			let resolved: { summary?: string; problems: string[] } = { problems: [] };
			let saved = copyHash;
			try {
				if ( type === GLOBAL_STYLES ) {
					resolved = await saveStylesCopy( host, site, file );
				} else {
					const converted = await convertCopy( host, site, file );
					saved = converted.hash ?? copyHash;
					resolved = converted.notes;
					await savePosts( host, site, [ { id: Number( id ), file } ] );
				}
			} catch ( error ) {
				reports.push( {
					key: `copy ${ id }`,
					post: id,
					problem: `${ label }: Studio could not save ${ file } to it: ${
						error instanceof Error ? error.message : String( error )
					}`,
				} );
				continue;
			}
			const post = await readWordPressSite( site.path, ( wp ) =>
				readPosts( wp ).find( ( each ) => String( each.id ) === id )
			);
			if ( type === GLOBAL_STYLES && post ) {
				stateResolvedStyles( site.path, post.version );
			}
			manifest[ id ] = { type, post: post?.version ?? postVersion, file: saved ?? '' };
			next[ id ] = `${ type } ${ manifest[ id ].post } ${ saved }`;
			reports.push( {
				key: `copy ${ id }`,
				post: id,
				summary: `${ label }: Studio saved ${ file } to it (${
					type === GLOBAL_STYLES ? 'PUT /wp/v2/global-styles' : 'wp_update_post()'
				})${ resolved.summary ? `. ${ resolved.summary }` : '' }`,
				problem: resolved.problems.length ? resolved.problems.join( '\n' ) : undefined,
			} );
		}
		await writeManifest( workspace, manifest );
		return { reports, next };
	},
};
