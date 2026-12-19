import type { SiteAccess } from '@studio/agent/core/site-access';

// Last live post_content the agent observed or wrote, keyed by site path and post ID.
const observed = new Map< string, string >();

const observationKey = ( sitePath: string, postId: string ) => `${ sitePath }\0${ postId }`;

export function resetLivePostContentObservations(): void {
	observed.clear();
}

export function rememberLivePostContent( sitePath: string, postId: string, content: string ): void {
	observed.set( observationKey( sitePath, postId ), content );
}

export function observedLivePostContent( sitePath: string, postId: string ): string | undefined {
	return observed.get( observationKey( sitePath, postId ) );
}

// WP-CLI prints one trailing newline after a `--field` value.
export function stripWpCliFieldNewline( stdout: string ): string {
	return stdout.endsWith( '\n' ) ? stdout.slice( 0, -1 ) : stdout;
}

const STALE_CONTENT_MESSAGE = ( postId: string ) =>
	`Nothing was saved: post ${ postId }'s live content must be read before it is overwritten. The user may have edited the page in WordPress since the last local copy. Read the current content with \`post get ${ postId } --field=post_content\`, base the edit on that, then update.`;

const CHANGED_CONTENT_MESSAGE = ( postId: string ) =>
	`Nothing was saved: post ${ postId }'s live content changed since it was last read. Read it again with \`post get ${ postId } --field=post_content\` and re-apply the edit on the current content.`;

export async function readLivePostContent(
	site: SiteAccess,
	postId: string,
	signal?: AbortSignal
): Promise< string > {
	const { exitCode, stdout, stderr } = await site.wpCli(
		[ 'post', 'get', postId, '--field=post_content' ],
		signal
	);
	if ( exitCode !== 0 ) {
		throw new Error(
			`Could not read the current content of post ${ postId }: ${ ( stderr || stdout ).trim() }`
		);
	}
	return stripWpCliFieldNewline( stdout );
}

export async function assertLivePostContentObserved(
	site: SiteAccess,
	postId: string,
	signal?: AbortSignal
): Promise< void > {
	const live = await readLivePostContent( site, postId, signal );
	const seen = observedLivePostContent( site.path, postId );
	if ( seen === undefined ) {
		throw new Error( STALE_CONTENT_MESSAGE( postId ) );
	}
	if ( seen !== live ) {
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

export function createdPostId( args: string[], stdout: string ): string | undefined {
	if ( args[ 0 ] !== 'post' || args[ 1 ] !== 'create' ) {
		return undefined;
	}
	const porcelain = stdout.trim();
	if ( /^\d+$/.test( porcelain ) ) {
		return porcelain;
	}
	return stdout.match( /(?:Created|Updated) post (\d+)/i )?.[ 1 ];
}

function evalPhp( args: string[] ): string | undefined {
	return args[ 0 ] === 'eval' ? args.slice( 1 ).join( ' ' ) : undefined;
}

export function evalWritesPostContent( args: string[] ): boolean {
	const php = evalPhp( args );
	return Boolean( php && /wp_(?:update|insert)_post/.test( php ) && /post_content/.test( php ) );
}

export function evalReadsPostContent( args: string[] ): boolean {
	const php = evalPhp( args );
	return Boolean(
		php &&
			( /get_post_field\s*\(\s*['"]post_content['"]/.test( php ) ||
				/--field=post_content/.test( php ) )
	);
}

export function evalPostId( args: string[] ): string | undefined {
	const php = evalPhp( args );
	if ( ! php ) {
		return undefined;
	}
	return (
		php.match( /['"]ID['"]\s*=>\s*(\d+)/ )?.[ 1 ] ??
		php.match( /get_post_field\s*\(\s*['"]post_content['"]\s*,\s*(\d+)/ )?.[ 1 ] ??
		php.match( /get_post(?:_field)?\s*\(\s*(\d+)/ )?.[ 1 ]
	);
}

export async function guardWpCliPostContentWrite(
	site: SiteAccess,
	args: string[],
	signal?: AbortSignal
): Promise< void > {
	const ids = postContentWriteIds( args );
	if ( evalWritesPostContent( args ) ) {
		const id = evalPostId( args );
		if ( ! id ) {
			throw new Error(
				'Nothing was saved: updating post content with `eval` needs a numeric post ID, and the live content must be read first. Use `post get <id> --field=post_content`, then `post update <id> <file>`.'
			);
		}
		ids.push( id );
	}

	for ( const id of ids ) {
		await assertLivePostContentObserved( site, id, signal );
	}
}

export async function rememberWpCliPostContent(
	site: SiteAccess,
	args: string[],
	stdout: string,
	signal?: AbortSignal
): Promise< void > {
	const createdId = createdPostId( args, stdout );
	if ( createdId ) {
		rememberLivePostContent(
			site.path,
			createdId,
			await readLivePostContent( site, createdId, signal )
		);
		return;
	}

	const readIds = postContentReadIds( args );
	if ( readIds.length === 1 && flagValue( args, 'field' ) === 'post_content' ) {
		rememberLivePostContent( site.path, readIds[ 0 ], stripWpCliFieldNewline( stdout ) );
		return;
	}
	if ( readIds.length ) {
		for ( const id of readIds ) {
			rememberLivePostContent( site.path, id, await readLivePostContent( site, id, signal ) );
		}
		return;
	}

	if ( evalReadsPostContent( args ) ) {
		const id = evalPostId( args );
		if ( id ) {
			rememberLivePostContent( site.path, id, await readLivePostContent( site, id, signal ) );
		}
		return;
	}

	const writtenIds = postContentWriteIds( args );
	if ( evalWritesPostContent( args ) ) {
		const id = evalPostId( args );
		if ( id ) {
			writtenIds.push( id );
		}
	}
	for ( const id of writtenIds ) {
		rememberLivePostContent( site.path, id, await readLivePostContent( site, id, signal ) );
	}
}

const WPCOM_CONTENT_PATH =
	/^\/(?:posts|pages|blocks|navigation)\/(\d+)\/?$|^\/(?:templates|template-parts)\/(.+)$/;

export function wpcomContentTarget( path: string ): { key: string; id: string } | undefined {
	const relative = path.startsWith( '/' ) ? path : `/${ path }`;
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

export function wpcomSiteKey( siteId: number ): string {
	return `wpcom:${ siteId }`;
}

export function assertWpcomContentObserved(
	siteId: number,
	targetKey: string,
	live: string
): void {
	const seen = observedLivePostContent( wpcomSiteKey( siteId ), targetKey );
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
