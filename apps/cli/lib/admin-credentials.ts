import { ADMIN_API_SECRET_HEADER, getAdminApiSecret } from '@studio/common/lib/admin-api-secret';
import { decodeAdminPassword } from '@studio/common/lib/passwords';
import { ServerConfig } from 'cli/lib/types/wordpress-server-ipc';

type AdminCredentialsConfig = Pick<
	ServerConfig,
	'adminUsername' | 'adminPassword' | 'adminEmail'
>;

const ADMIN_API_PATH = '/?studio-admin-api';

const NETWORK_RETRY_DELAYS_MS = [ 250, 500 ];

type SetAdminCredentialsRequestBody = {
	action: 'set_admin_password';
	username?: string;
	password?: string;
	email?: string;
};

export function shouldSetAdminCredentials( config: AdminCredentialsConfig ): boolean {
	return Boolean( config.adminPassword || config.adminUsername || config.adminEmail );
}

export function getSetAdminCredentialsRequestBody(
	config: AdminCredentialsConfig
): SetAdminCredentialsRequestBody {
	// The password is always sent: creating a user requires one, so omitting it fails the
	// request outright when adminUsername names a user that does not exist yet.
	return {
		action: 'set_admin_password',
		password: decodeAdminPassword( config.adminPassword ),
		...( config.adminUsername && { username: config.adminUsername } ),
		...( config.adminEmail && { email: config.adminEmail } ),
	};
}

// Applies the configured admin credentials through the running site's admin API.
export async function requestSetAdminCredentials(
	config: AdminCredentialsConfig & Pick< ServerConfig, 'port' >,
	signal?: AbortSignal
): Promise< void > {
	if ( ! shouldSetAdminCredentials( config ) ) {
		return;
	}

	// Setting the credentials is idempotent, so retrying after a network error is safe.
	// The site's server sometimes drops the first connections right after it starts.
	let response: Response;
	for ( let attempt = 0; ; attempt++ ) {
		try {
			response = await postSetAdminCredentials(
				`http://localhost:${ config.port }`,
				config,
				signal
			);
			break;
		} catch ( error ) {
			if ( ! isNetworkError( error ) || signal?.aborted ) {
				throw error;
			}
			if ( attempt >= NETWORK_RETRY_DELAYS_MS.length ) {
				throw Object.assign( new Error( describeNetworkError( error ) ), { cause: error } );
			}
			await delay( NETWORK_RETRY_DELAYS_MS[ attempt ], signal );
		}
	}
	if ( ! response.ok ) {
		throw new Error( await getAdminApiErrorMessage( response ) );
	}
}

// Posts the configured admin credentials to the admin API of the site at `siteUrl`.
export async function postSetAdminCredentials(
	siteUrl: string,
	config: AdminCredentialsConfig,
	signal?: AbortSignal
): Promise< Response > {
	return fetch( new URL( ADMIN_API_PATH, siteUrl ), {
		method: 'POST',
		headers: { [ ADMIN_API_SECRET_HEADER ]: await getAdminApiSecret() },
		body: toUrlSearchParams( getSetAdminCredentialsRequestBody( config ) ),
		signal,
	} );
}

function isNetworkError( error: unknown ): error is TypeError {
	return error instanceof TypeError;
}

// undici reports every network failure as "fetch failed" and keeps the reason in `cause`.
function describeNetworkError( error: TypeError ): string {
	const cause = ( error as { cause?: unknown } ).cause;
	if ( ! cause || typeof cause !== 'object' ) {
		return error.message;
	}
	const { code, message, errors } = cause as {
		code?: unknown;
		message?: unknown;
		errors?: unknown;
	};
	// Happy Eyeballs rejects with an AggregateError of one error per address tried.
	if ( Array.isArray( errors ) && errors.length > 0 ) {
		const codes = errors.map(
			( item ) => ( item as { code?: unknown; message?: unknown } )?.code ?? item?.message
		);
		return `${ error.message } (${ codes.join( ', ' ) })`;
	}
	const details = [ code, message ].filter( Boolean ).join( ': ' );
	return details ? `${ error.message } (${ details })` : error.message;
}

function delay( ms: number, signal?: AbortSignal ): Promise< void > {
	return new Promise( ( resolve, reject ) => {
		const onAbort = () => {
			clearTimeout( timer );
			reject( signal?.reason ?? new Error( 'Aborted' ) );
		};
		const timer = setTimeout( () => {
			signal?.removeEventListener( 'abort', onAbort );
			resolve();
		}, ms );
		if ( signal?.aborted ) {
			onAbort();
			return;
		}
		signal?.addEventListener( 'abort', onAbort, { once: true } );
	} );
}

async function getAdminApiErrorMessage( response: Response ): Promise< string > {
	const text = await response.text();
	try {
		const result = JSON.parse( text ) as { error?: string };
		return result.error ?? text;
	} catch {
		return text || response.statusText;
	}
}

function toUrlSearchParams( body: SetAdminCredentialsRequestBody ): URLSearchParams {
	const params = new URLSearchParams();

	for ( const [ key, value ] of Object.entries( body ) ) {
		if ( value ) {
			params.set( key, value );
		}
	}

	return params;
}
