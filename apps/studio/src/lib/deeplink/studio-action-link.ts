import { PROTOCOL_PREFIX } from '@studio/common/constants';

export type StudioAction =
	| { action: 'import-site'; url: string; name?: string }
	| { action: 'new-site' }
	| { action: 'open-site'; siteId: string }
	| { action: 'open-site-conversation'; siteId: string; conversationId: string }
	// Pulls a WordPress.com or Pressable site into the local site connected to it, or a new one.
	| { action: 'pull-site'; remoteSiteId: number }
	// Fills in the SSH form of Add site; nothing connects until the user submits it.
	| { action: 'connect-ssh-site'; server: string; port?: number; path?: string; wpUser?: string };

const CONNECT_SSH_SITE_PARAMS = [ 'server', 'port', 'path', 'wpUser' ] as const;

// `user@host`, neither part starting with `-`, which `ssh` would read as an option.
const isSshServer = ( value: string ) => /^[\w][\w.-]*@[A-Za-z0-9][\w.-]*$/.test( value );

function parseConnectSshSite( url: URL ): StudioAction | null {
	const keys = [ ...url.searchParams.keys() ];
	if (
		new Set( keys ).size !== keys.length ||
		keys.some( ( key ) => ! ( CONNECT_SSH_SITE_PARAMS as readonly string[] ).includes( key ) )
	) {
		return null;
	}
	const values = Object.fromEntries( url.searchParams );
	if (
		Object.values( values ).some(
			( value ) => ! value.trim() || value.length > 255 || /\p{Cc}/u.test( value )
		)
	) {
		return null;
	}
	const { server, port, path, wpUser } = values;
	if (
		! server ||
		! isSshServer( server ) ||
		( port !== undefined && ( ! /^[1-9][0-9]{0,4}$/.test( port ) || Number( port ) > 65535 ) ) ||
		( path !== undefined && ( ! path.startsWith( '/' ) || ! path.replace( /\/+$/, '' ) ) )
	) {
		return null;
	}
	return {
		action: 'connect-ssh-site',
		server,
		...( port ? { port: Number( port ) } : {} ),
		...( path ? { path } : {} ),
		...( wpUser ? { wpUser } : {} ),
	};
}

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

export function buildStudioActionLink( target: StudioAction ): string {
	const url = new URL( `${ PROTOCOL_PREFIX }://app/v1/${ target.action }` );
	if ( target.action === 'open-site-conversation' ) {
		url.searchParams.set( 'id', target.siteId );
		url.searchParams.set( 'conversation', target.conversationId );
	} else if ( target.action === 'open-site' ) {
		url.searchParams.set( 'id', target.siteId );
	} else if ( target.action === 'pull-site' ) {
		url.searchParams.set( 'remoteSiteId', String( target.remoteSiteId ) );
	}
	if ( target.action === 'import-site' ) {
		url.searchParams.set( 'url', target.url );
		if ( target.name ) url.searchParams.set( 'name', target.name );
	}
	if ( target.action === 'connect-ssh-site' ) {
		url.searchParams.set( 'server', target.server );
		if ( target.port ) url.searchParams.set( 'port', String( target.port ) );
		if ( target.path ) url.searchParams.set( 'path', target.path );
		if ( target.wpUser ) url.searchParams.set( 'wpUser', target.wpUser );
	}
	return url.href;
}

export function parseStudioActionLink( value: string ): StudioAction | null {
	try {
		const url = new URL( value );
		if (
			url.protocol !== `${ PROTOCOL_PREFIX }:` ||
			url.host !== 'app' ||
			url.username ||
			url.password ||
			url.hash
		) {
			return null;
		}
		if ( url.pathname === '/v1/new-site' && ! url.search ) {
			return { action: 'new-site' };
		}
		if ( url.pathname === '/v1/import-site' ) {
			const urls = url.searchParams.getAll( 'url' );
			const names = url.searchParams.getAll( 'name' );
			if (
				urls.length !== 1 ||
				names.length > 1 ||
				[ ...url.searchParams.keys() ].some( ( key ) => key !== 'url' && key !== 'name' ) ||
				! isAllowedBackupUrl( urls[ 0 ] ) ||
				( names.length === 1 && ( ! names[ 0 ].trim() || names[ 0 ].length > 255 ) )
			)
				return null;
			return {
				action: 'import-site',
				url: urls[ 0 ],
				...( names.length ? { name: names[ 0 ] } : {} ),
			};
		}
		if ( url.pathname === '/v1/connect-ssh-site' ) {
			return parseConnectSshSite( url );
		}
		const remoteSiteIds = url.searchParams.getAll( 'remoteSiteId' );
		if (
			url.pathname === '/v1/pull-site' &&
			[ ...url.searchParams.keys() ].length === 1 &&
			remoteSiteIds.length === 1 &&
			/^[1-9][0-9]*$/.test( remoteSiteIds[ 0 ] )
		) {
			return { action: 'pull-site', remoteSiteId: Number( remoteSiteIds[ 0 ] ) };
		}
		const ids = url.searchParams.getAll( 'id' );
		const conversations = url.searchParams.getAll( 'conversation' );
		if (
			url.pathname === '/v1/open-site-conversation' &&
			url.searchParams.size === 2 &&
			ids.length === 1 &&
			ids[ 0 ].trim() &&
			conversations.length === 1 &&
			conversations[ 0 ].trim()
		) {
			return {
				action: 'open-site-conversation',
				siteId: ids[ 0 ],
				conversationId: conversations[ 0 ],
			};
		}
		if ( url.pathname === '/v1/open-site' && ids.length === 1 && ids[ 0 ].trim() ) {
			return { action: 'open-site', siteId: ids[ 0 ] };
		}
	} catch {
		return null;
	}
	return null;
}
