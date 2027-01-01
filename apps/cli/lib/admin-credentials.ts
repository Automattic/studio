import { ADMIN_API_SECRET_HEADER, getAdminApiSecret } from '@studio/common/lib/admin-api-secret';
import { isErrnoException } from '@studio/common/lib/is-errno-exception';
import { decodeAdminPassword } from '@studio/common/lib/passwords';
import { ServerConfig } from 'cli/lib/types/wordpress-server-ipc';

type AdminCredentialsConfig = Pick<
	ServerConfig,
	'adminUsername' | 'adminPassword' | 'adminEmail'
>;

const ADMIN_API_PATH = '/?studio-admin-api';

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

	let response: Response;
	try {
		response = await postSetAdminCredentials( `http://localhost:${ config.port }`, config, signal );
	} catch ( error ) {
		throw withConnectionErrorCode( error );
	}
	if ( response.status >= 300 && response.status < 400 ) {
		await response.body?.cancel();
		throw new Error(
			'The site redirected the request. Look for code that redirects every visit, such as a forced HTTPS or domain redirect in wp-config.php or wp-content/mu-plugins.'
		);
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
		// Following a redirect would carry the secret and the password to wherever the site points.
		redirect: 'manual',
		signal,
	} );
}

// `fetch` reports every connection failure as "fetch failed" and keeps the reason in its cause.
function withConnectionErrorCode( error: unknown ): unknown {
	if ( ! ( error instanceof TypeError ) ) {
		return error;
	}
	const { cause } = error as { cause?: unknown };
	if ( isErrnoException( cause ) && cause.code ) {
		return new Error( `${ error.message } (${ cause.code })` );
	}
	return error;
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
