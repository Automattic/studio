import { classifyContentEdit } from './in-place-content-edit';
import type { SiteAccess } from '@studio/agent/core/site-access';

// On multisite, different sites can have the same numeric post ID.
function siteOptions( args: string[] ) {
	return args.filter( ( arg ) => /^--(?:url|path|blog)=/.test( arg ) );
}
function commandArgs( args: string[] ) {
	return args.slice( args.findIndex( ( arg ) => ! arg.startsWith( '--' ) ) );
}
const observationKey = ( site: SiteAccess, postId: string, options: string[] ) =>
	JSON.stringify( [ site.url, site.path, postId, ...options ] );

// WP-CLI prints one trailing newline after a `--field` value.
function stripWpCliFieldNewline( stdout: string ): string {
	return stdout.endsWith( '\n' ) ? stdout.slice( 0, -1 ) : stdout;
}

const STALE_CONTENT_MESSAGE = ( postId: string ) =>
	`Nothing was saved: post ${ postId }'s live content must be read before it is overwritten. The user may have edited the page in WordPress since the last local copy. Read the current content with \`post get ${ postId } --field=post_content\`, base the edit on that, then update.`;

const CHANGED_CONTENT_MESSAGE = ( postId: string ) =>
	`Nothing was saved: post ${ postId }'s live content changed since it was last read. Read it again with \`post get ${ postId } --field=post_content\` and re-apply the edit on the current content.`;

async function readLivePostContent(
	site: SiteAccess,
	postId: string,
	options: string[],
	signal?: AbortSignal
): Promise< string > {
	const { exitCode, stdout, stderr } = await site.wpCli(
		[ 'post', 'get', postId, '--field=post_content', ...options ],
		signal
	);
	if ( exitCode !== 0 ) {
		throw new Error(
			`Could not read the current content of post ${ postId }: ${ ( stderr || stdout ).trim() }`
		);
	}
	return stripWpCliFieldNewline( stdout );
}

async function assertLivePostContentObserved(
	observed: Map< string, string >,
	site: SiteAccess,
	postId: string,
	options: string[],
	signal?: AbortSignal
): Promise< void > {
	const key = observationKey( site, postId, options );
	const seen = observed.get( key );
	if ( seen === undefined ) {
		throw new Error( STALE_CONTENT_MESSAGE( postId ) );
	}
	const live = await readLivePostContent( site, postId, options, signal );
	if ( seen !== live || observed.get( key ) !== seen ) {
		throw new Error( CHANGED_CONTENT_MESSAGE( postId ) );
	}
}

function flagValue( args: string[], name: string ): string | undefined {
	const prefix = `--${ name }=`;
	const match = args.find( ( arg ) => arg.startsWith( prefix ) );
	if ( match ) {
		return match.slice( prefix.length );
	}
	const index = args.indexOf( `--${ name }` );
	if ( index !== -1 && args[ index + 1 ] && ! args[ index + 1 ].startsWith( '-' ) ) {
		return args[ index + 1 ];
	}
	return undefined;
}

function positionalArgs( args: string[] ): string[] {
	return args.filter( ( arg ) => ! arg.startsWith( '-' ) );
}

function numericIds( values: string[] ): string[] {
	return values.filter( ( value ) => /^\d+$/.test( value ) );
}

export function postContentWriteIds( args: string[] ): string[] {
	if ( args[ 0 ] !== 'post' || args[ 1 ] !== 'update' ) {
		return [];
	}

	const positionals = positionalArgs( args.slice( 2 ) );
	const ids = numericIds( positionals );
	const writesContent =
		flagValue( args, 'post_content' ) !== undefined ||
		positionals.some( ( value ) => ! /^\d+$/.test( value ) );
	return writesContent ? ids : [];
}

export function postContentReadIds( args: string[] ): string[] {
	if ( args[ 0 ] === 'post' && args[ 1 ] === 'get' ) {
		return numericIds( positionalArgs( args.slice( 2 ) ) );
	}
	return [];
}

function createdPostId( args: string[], stdout: string ): string | undefined {
	if ( args[ 0 ] !== 'post' || args[ 1 ] !== 'create' ) {
		return undefined;
	}
	const porcelain = stdout.trim();
	if ( /^\d+$/.test( porcelain ) ) {
		return porcelain;
	}
	return stdout.match( /(?:Created|Updated) post (\d+)/i )?.[ 1 ];
}

// The content a `post create` or `post update` saves, from `--post_content` or its file.
async function savedPostContent( site: SiteAccess, args: string[] ): Promise< string | undefined > {
	const inline = flagValue( args, 'post_content' );
	if ( inline !== undefined ) {
		return inline;
	}
	const file = positionalArgs( args.slice( 2 ) ).find( ( value ) => ! /^\d+$/.test( value ) );
	if ( ! file ) {
		return undefined;
	}
	try {
		return new TextDecoder().decode( await site.files.read( site.resolve( file ) ) );
	} catch {
		return undefined;
	}
}

function evalPhp( args: string[] ): string | undefined {
	return args[ 0 ] === 'eval' ? args.slice( 1 ).join( ' ' ) : undefined;
}

export function evalWritesPostContent( args: string[] ): boolean {
	const php = evalPhp( args );
	return Boolean( php && /wp_(?:update|insert)_post/.test( php ) && /post_content/.test( php ) );
}

export function evalPostId( args: string[] ): string | undefined {
	const php = evalPhp( args );
	if ( ! php ) {
		return undefined;
	}
	const matches = [ ...php.matchAll( /['"]ID['"]\s*=>\s*['"]?(\d+)['"]?\s*(?=[,)\]])/g ) ];
	return matches.length === 1 ? matches[ 0 ][ 1 ] : undefined;
}

export async function guardWpCliPostContentWrite(
	observed: Map< string, string >,
	site: SiteAccess,
	args: string[],
	signal?: AbortSignal
): Promise< void > {
	const command = commandArgs( args );
	const ids = postContentWriteIds( command );
	if ( evalWritesPostContent( command ) ) {
		const php = command.slice( 1 ).join( ' ' );
		if ( /wp_insert_post\s*\(/.test( php ) && ! /wp_update_post|['"]ID['"]/.test( php ) ) {
			return;
		}
		if ( classifyContentEdit( php ) !== 'other' ) {
			return;
		}
		const id = evalPostId( command );
		if ( ! id ) {
			throw new Error(
				'Nothing was saved: updating post content with `eval` needs a numeric post ID, and the live content must be read first. Use `post get <id> --field=post_content`, then `post update <id> <file>`. To change several posts, build the new content of each post from its own `get_post_field( "post_content", $id, "raw" )` in the same `eval`, not from a file.'
			);
		}
		ids.push( id );
	}

	for ( const id of ids ) {
		await assertLivePostContentObserved( observed, site, id, siteOptions( args ), signal );
	}
}

export async function rememberWpCliPostContent(
	observed: Map< string, string >,
	site: SiteAccess,
	args: string[],
	stdout: string
): Promise< void > {
	const command = commandArgs( args );
	const createdId = createdPostId( command, stdout );
	if ( createdId ) {
		observed.set(
			observationKey( site, createdId, siteOptions( args ) ),
			( await savedPostContent( site, command ) ) ?? ''
		);
		return;
	}

	// The agent knows what it saved, so it can save again. If the site holds anything else by then,
	// such as an editor save, the check before the next write sees the difference.
	const writtenIds = postContentWriteIds( command );
	if ( writtenIds.length ) {
		const saved = await savedPostContent( site, command );
		for ( const id of saved === undefined ? [] : writtenIds ) {
			observed.set( observationKey( site, id, siteOptions( args ) ), saved! );
		}
		return;
	}

	// Only remember content returned to this chat. A second lookup could see an
	// intervening editor save that the agent never received.
	const ids = postContentReadIds( command );
	if ( ids.length !== 1 ) {
		return;
	}
	const key = observationKey( site, ids[ 0 ], siteOptions( args ) );
	if ( flagValue( command, 'field' ) === 'post_content' ) {
		observed.set( key, stripWpCliFieldNewline( stdout ) );
	} else if ( flagValue( command, 'format' ) === 'json' && ! flagValue( command, 'field' ) ) {
		try {
			const post = JSON.parse( stdout );
			if ( typeof post?.post_content === 'string' ) {
				observed.set( key, post.post_content );
			}
		} catch {
			// Warnings can make WP-CLI output invalid JSON.
		}
	}
}

const WPCOM_CONTENT_PATH =
	/^\/(?:posts|pages|blocks|navigation)\/(\d+)\/?$|^\/(?:templates|template-parts)\/(.+)$/;

export function wpcomContentTarget( path: string ): { key: string; id: string } | undefined {
	const [ pathname ] = path.split( /[?#]/, 1 );
	const relative = pathname.startsWith( '/' ) ? pathname : `/${ pathname }`;
	const match = relative.match( WPCOM_CONTENT_PATH );
	if ( ! match ) {
		return undefined;
	}
	const id = match[ 1 ] ?? match[ 2 ];
	return id ? { key: relative.replace( /\/$/, '' ), id } : undefined;
}

export function wpcomRawContent( result: unknown ): string | undefined {
	if ( ! result || typeof result !== 'object' ) {
		return undefined;
	}
	const content = ( result as { content?: unknown } ).content;
	if ( typeof content === 'string' ) {
		return content;
	}
	if ( content && typeof content === 'object' && 'raw' in content ) {
		const raw = ( content as { raw?: unknown } ).raw;
		return typeof raw === 'string' ? raw : undefined;
	}
	return undefined;
}

export function wpcomBodyWritesContent( body: Record< string, unknown > | undefined ): boolean {
	return Boolean( body && Object.prototype.hasOwnProperty.call( body, 'content' ) );
}

export function assertWpcomContentObserved(
	seen: string | undefined,
	targetKey: string,
	live: string
): void {
	if ( seen === undefined ) {
		throw new Error(
			`Nothing was saved: the live content of ${ targetKey } must be read before it is overwritten. Fetch it with GET ${ targetKey }?context=edit, base the update on that response, then write.`
		);
	}
	if ( seen !== live ) {
		throw new Error(
			`Nothing was saved: the live content of ${ targetKey } changed since it was last read. Fetch GET ${ targetKey }?context=edit again and re-apply the edit on the current content.`
		);
	}
}
