import { captureException, init } from '@sentry/browser';
import { SENTRY_DSN } from '@studio/common/constants';
import { prepareErrorEvent, setErrorReporter } from '@studio/common/lib/error-reporting';
import { ServiceError } from './service';

// The release Studio Cloud reports under, set by the build (`apps/ui/vite.config.ts`): null in a
// local build, which reports nothing.
declare const __SENTRY_RELEASE__: string | null;

/**
 * What the user did or was clearly told, rather than a failure: a stopped request, or the service
 * or WordPress.com refusing one (signed out, no access to the site). `prepareErrorEvent` drops the
 * errors marked `expected` besides.
 */
export function isExpectedError( error: unknown ): boolean {
	if ( typeof error !== 'object' || error === null ) {
		return false;
	}
	const { name, statusCode, code } = error as {
		name?: unknown;
		statusCode?: unknown;
		code?: unknown;
	};
	if ( name === 'AbortError' || code === 'rest_cannot_view' ) {
		return true;
	}
	// WordPress.com's client's errors have a `statusCode`.
	const refused = error instanceof ServiceError ? error.status : statusCode;
	return typeof refused === 'number' && refused >= 400 && refused < 500;
}

/** Reports the shared worker's errors (the agent, SSH, chats) to the page's Sentry project. */
export function setupWorkerErrorReporting(): void {
	if ( ! __SENTRY_RELEASE__ || ! import.meta.env.PROD ) {
		return;
	}
	init( {
		dsn: SENTRY_DSN,
		release: __SENTRY_RELEASE__,
		environment: 'production',
		initialScope: { tags: { surface: 'web', runtime: 'worker' } },
		beforeSend: ( event, hint ) =>
			isExpectedError( hint.originalException ) ? null : prepareErrorEvent( event, hint ),
	} );
	setErrorReporter( captureException );
}

/** An error whose message tells the user what to do: not reported. */
export function expectedError( message: string ): Error {
	return Object.assign( new Error( message ), { expected: true } );
}
