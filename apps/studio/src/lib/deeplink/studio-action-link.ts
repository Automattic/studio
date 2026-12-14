import { PROTOCOL_PREFIX } from '@studio/common/constants';

// Where a link was shared, such as `preview-badge` or `remix`, for the deep link's Tracks events.
type Ref = { ref?: string };

export type StudioAction = Ref &
	(
		| { action: 'import-site'; url: string; name?: string }
		| { action: 'new-site' }
		| { action: 'open-site'; siteId: string }
		// Pulls a WordPress.com or Pressable site into the local site connected to it, or a new one.
		| { action: 'pull-site'; remoteSiteId: number }
	);

export function isAllowedBackupUrl( value: string ): boolean {
	try {
		const url = new URL( value );
		return (
			url.protocol === 'https:' &&
			url.hostname === 'liberate.sh' &&
			! url.username &&
			! url.password &&
			! url.port &&
			! url.hash
		);
	} catch {
		return false;
	}
}

/** The link's `ref`, when it is a short slug. Any other value is dropped rather than failing the link. */
export function parseDeeplinkRef( url: URL ): string | undefined {
	const ref = url.searchParams.get( 'ref' );
	return ref && /^[a-z0-9][a-z0-9_-]{0,31}$/.test( ref ) ? ref : undefined;
}

export function buildStudioActionLink( target: StudioAction ): string {
	const url = new URL( `${ PROTOCOL_PREFIX }://app/v1/${ target.action }` );
	if ( target.action === 'open-site' ) {
		url.searchParams.set( 'id', target.siteId );
	} else if ( target.action === 'pull-site' ) {
		url.searchParams.set( 'remoteSiteId', String( target.remoteSiteId ) );
	} else if ( target.action === 'import-site' ) {
		url.searchParams.set( 'url', target.url );
		if ( target.name ) url.searchParams.set( 'name', target.name );
	}
	if ( target.ref ) url.searchParams.set( 'ref', target.ref );
	return url.href;
}

const ACTION_KEYS: Record< StudioAction[ 'action' ], string[] > = {
	'import-site': [ 'url', 'name' ],
	'new-site': [],
	'open-site': [ 'id' ],
	'pull-site': [ 'remoteSiteId' ],
};

function isActionName( value: string ): value is StudioAction[ 'action' ] {
	return Object.keys( ACTION_KEYS ).includes( value );
}

function parseAction( action: StudioAction[ 'action' ], params: URLSearchParams ) {
	const name = params.get( 'name' );
	const url = params.get( 'url' );
	const id = params.get( 'id' );
	const remoteSiteId = params.get( 'remoteSiteId' );
	switch ( action ) {
		case 'new-site':
			return { action } as const;
		case 'import-site':
			if (
				! url ||
				! isAllowedBackupUrl( url ) ||
				( name !== null && ( ! name.trim() || name.length > 255 ) )
			)
				return null;
			return { action, url, ...( name !== null ? { name } : {} ) } as const;
		case 'pull-site':
			return remoteSiteId && /^[1-9][0-9]*$/.test( remoteSiteId )
				? ( { action, remoteSiteId: Number( remoteSiteId ) } as const )
				: null;
		case 'open-site':
			return id?.trim() ? ( { action, siteId: id } as const ) : null;
	}
}

export function parseStudioActionLink( value: string ): StudioAction | null {
	try {
		const url = new URL( value );
		const action = url.pathname.replace( /^\/v1\//, '' );
		if (
			url.protocol !== `${ PROTOCOL_PREFIX }:` ||
			url.host !== 'app' ||
			url.username ||
			url.password ||
			url.hash ||
			! url.pathname.startsWith( '/v1/' ) ||
			! isActionName( action )
		) {
			return null;
		}
		const allowed = [ ...ACTION_KEYS[ action ], 'ref' ];
		const keys = [ ...url.searchParams.keys() ];
		if (
			keys.some( ( key ) => ! allowed.includes( key ) ) ||
			new Set( keys ).size !== keys.length
		) {
			return null;
		}
		const target = parseAction( action, url.searchParams );
		if ( ! target ) return null;
		const ref = parseDeeplinkRef( url );
		return ref ? { ...target, ref } : target;
	} catch {
		return null;
	}
}
