import { connectProvider } from '@studio/common/lib/ai-settings';
import { readAuthToken, type StoredAuthToken } from '@studio/common/lib/auth-token';
import {
	createAuthAttempt,
	getAuthFailureReason,
	getAuthTracksProps,
	type AuthAttempt,
	type AuthAnalytics,
} from '@studio/common/lib/auth-tracks';
import { AUTH_EVENTS } from '@studio/common/lib/cli-events';
import { getProviderServices } from '@studio/providers/services';
import { getSignInUrl } from '@studio/providers/wpcom';
import { __, sprintf } from '@wordpress/i18n';
import {
	AUTH_CALLBACK_PORT,
	startAuthCallbackServer,
	type AuthCallbackServer,
} from 'cli/lib/auth-callback-server';
import { openBrowser } from 'cli/lib/browser';
import { emitCliEvent } from 'cli/lib/daemon-client';
import { getAppLocale } from 'cli/lib/i18n';
import { confirm, input } from 'cli/lib/prompts';
import { getTracksOrigin, recordTracksEvent, TRACKS_EVENTS } from 'cli/lib/tracks';
import { maybeShowUsageNotice, writeUsageNoticeBanner } from 'cli/lib/usage-notice';
import { LoggerError } from 'cli/logger';

const CLI_REDIRECT_URI = `https://developer.wordpress.com/copy-oauth-token`;

// The authorization page shows the token for the user to copy back. `ref` says which prompt asked.
export async function getCliAuthenticationUrl( ref?: string ): Promise< string > {
	return getSignInUrl( { redirectUri: CLI_REDIRECT_URI, locale: await getAppLocale(), ref } );
}

// Checks a pasted token against WordPress.com and stores it. Throws a
// user-facing LoggerError when it fails.
export async function storeAuthToken( accessToken: string, attempt?: AuthAttempt ) {
	// The copy-token flow has no signup route, including in the MCP library.
	const authProps = {
		...( attempt ? getAuthTracksProps( attempt ) : {} ),
		source: attempt?.source ?? ( getTracksOrigin().channel === 'studio-mcp' ? 'unknown' : 'cli' ),
		account_type: undefined,
	};

	let authToken: StoredAuthToken | null;
	try {
		await connectProvider( getProviderServices( 'wpcom' ), 'sign-in', {
			access_token: accessToken,
		} );
		authToken = await readAuthToken();
	} catch ( error ) {
		await recordTracksEvent( TRACKS_EVENTS.WPCOM_AUTH, {
			...authProps,
			success: false,
			failure_reason: getAuthFailureReason( error ),
		} ).catch( () => undefined );
		throw new LoggerError( __( 'Authentication failed. Please try again.' ), error );
	}
	if ( ! authToken ) {
		throw new LoggerError( __( 'Authentication failed. Please try again.' ) );
	}

	// After the token is stored — the wrapper reads it to resolve `is_a11n`.
	await recordTracksEvent( TRACKS_EVENTS.WPCOM_AUTH, {
		...authProps,
		success: true,
	} ).catch( () => undefined );

	try {
		await emitCliEvent( { event: AUTH_EVENTS.LOGIN, data: { token: authToken } } );
	} catch {
		// Best-effort: don't mask successful auth if event emission fails
	}
	return authToken;
}

// What the user pastes when the browser can't reach this computer: the address the browser
// landed on, with the token in its fragment, or the token on its own.
function readPastedToken( pasted: string ): string {
	const text = pasted.trim();
	const fragment = text.includes( '#' ) ? text.slice( text.indexOf( '#' ) + 1 ) : text;
	if ( fragment.includes( 'access_token=' ) ) {
		return new URLSearchParams( fragment ).get( 'access_token' )?.trim() ?? '';
	}
	return text;
}

/**
 * Signs in through the browser: opens the authorization page and shows its URL for other devices.
 * WordPress.com sends the browser back to a page this computer serves, which hands the token to
 * the CLI. In a terminal, the user can paste the address the browser landed on instead, for when
 * the browser runs on another device. Throws a user-facing LoggerError when it fails.
 */
export async function signInInteractively(
	analytics: AuthAnalytics = { placement: 'cli', intent: 'account' }
): Promise< StoredAuthToken > {
	const attempt = createAuthAttempt( 'cli', false, analytics );
	const props = { ...getAuthTracksProps( attempt ), account_type: undefined };
	void recordTracksEvent( TRACKS_EVENTS.WPCOM_AUTH_STARTED, props ).catch( () => undefined );
	// Before the login, so the login itself is linked to the account.
	await maybeShowUsageNotice( writeUsageNoticeBanner, { beforeLogin: true } );

	let callback: AuthCallbackServer< StoredAuthToken > | undefined;
	try {
		callback = await startAuthCallbackServer( attempt.auth_attempt_id, ( token ) =>
			storeAuthToken( token, attempt )
		);
	} catch {
		console.log( '' );
		console.log(
			sprintf(
				/* translators: %d: port number */
				__(
					'Port %d is in use, for example by `studio ui`, so the login falls back to pasting a token.'
				),
				AUTH_CALLBACK_PORT
			)
		);
	}
	const interactive = !! ( process.stdin.isTTY && process.stdout.isTTY );
	if ( ! callback && ! interactive ) {
		throw authRequiredError();
	}

	const locale = await getAppLocale();
	const authUrl = callback
		? getSignInUrl( { redirectUri: callback.redirectUri, locale, state: attempt.auth_attempt_id } )
		: await getCliAuthenticationUrl();
	try {
		await openBrowser( authUrl );
	} catch {
		void recordTracksEvent( TRACKS_EVENTS.WPCOM_AUTH_LAUNCH_FAILED, props ).catch(
			() => undefined
		);
		// The URL below works on any device.
	}

	console.log( '' );
	console.log( __( 'To log in, open this URL in a browser and approve access:' ) );
	console.log( authUrl );
	console.log( '' );
	if ( callback ) {
		console.log( __( 'Waiting for you to approve access in the browser…' ) );
		if ( interactive ) {
			console.log(
				__( 'If the browser runs on another device, paste the address it shows after you approve.' )
			);
		}
		console.log( '' );
	} else {
		console.log( __( 'After approving access, copy the generated token and paste it here.' ) );
		console.log( '' );
	}

	const pasting = new AbortController();
	try {
		const paste = async () => {
			const pasted = await input(
				{ message: callback ? __( 'Address or token:' ) : __( 'Authentication token:' ) },
				{ signal: pasting.signal }
			);
			return storeAuthToken( readPastedToken( pasted ), attempt );
		};
		if ( ! callback ) {
			return await paste();
		}
		return await Promise.race( [ callback.result, ...( interactive ? [ paste() ] : [] ) ] );
	} catch ( error ) {
		if ( error instanceof Error && error.name === 'ExitPromptError' ) {
			void recordTracksEvent( TRACKS_EVENTS.WPCOM_AUTH_CANCELLED, props ).catch( () => undefined );
		}
		throw error;
	} finally {
		pasting.abort();
		callback?.close();
	}
}

export function authRequiredError( failureCode = 'auth_required' ): LoggerError {
	return new LoggerError(
		__(
			'Authentication required. Run `studio auth login` in your own terminal to sign in to WordPress.com.'
		),
		undefined,
		failureCode
	);
}

/**
 * Returns the stored WordPress.com token. When there is none and someone is at the terminal, offers
 * to sign them in and carries on with the command. Otherwise (declined, or the app, agents and
 * scripts) throws a LoggerError tagged with `failureCode`.
 */
export async function requireAuthToken(
	failureCode = 'auth_required'
): Promise< StoredAuthToken > {
	const token = await readAuthToken();
	if ( token ) {
		return token;
	}
	if ( process.stdin.isTTY && process.stdout.isTTY ) {
		const analytics: AuthAnalytics = {
			placement: 'cli',
			intent: 'account',
			journey_id: crypto.randomUUID(),
		};
		const [ accepted ] = await Promise.all( [
			confirm( { message: __( "You're not logged in to WordPress.com. Log in now?" ) } ),
			recordTracksEvent( TRACKS_EVENTS.ACCOUNT_PROMPT_VIEWED, {
				source: 'cli',
				...analytics,
			} ).catch( () => undefined ),
		] );
		if ( accepted ) {
			return signInInteractively( analytics );
		}
	}
	throw authRequiredError( failureCode );
}
