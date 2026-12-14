import { SENTRY_DSN } from '@studio/common/constants';
import {
	HOST_REPORTS_CLI_ERRORS_ENV,
	prepareErrorEvent,
	setErrorReporter,
} from '@studio/common/lib/error-reporting';
import { getSentryReleaseInfo } from '@studio/common/lib/sentry-release';

const hostReportsFailures = process.env[ HOST_REPORTS_CLI_ERRORS_ENV ] === '1';

async function initSentry() {
	const { sentryRelease, isDevEnvironment } = getSentryReleaseInfo( __STUDIO_CLI_VERSION__ );
	if ( isDevEnvironment ) {
		return;
	}

	const [ Sentry, { readSentryUserId } ] = await Promise.all( [
		import( '@sentry/node' ),
		import( '@studio/common/lib/install' ),
	] );
	const sentryUserId = readSentryUserId();
	Sentry.init( {
		dsn: SENTRY_DSN,
		release: sentryRelease,
		environment: 'production',
		initialScope: {
			tags: { surface: 'cli', distribution: __IS_PACKAGED_FOR_NPM__ ? 'npm' : 'app' },
			user: sentryUserId ? { id: sentryUserId } : undefined,
		},
		// A command that keeps running would add what it logs and the URLs it requests to its later reports.
		maxBreadcrumbs: 0,
		// Its module-load hooks only serve tracing, which the CLI doesn't use.
		enableRuntimeChannelInjection: false,
		// Bootstrap handles crashes. A session per process would count every command as a session.
		integrations: ( defaults ) =>
			defaults.filter(
				( { name } ) =>
					! [ 'ProcessSession', 'OnUncaughtException', 'OnUnhandledRejection' ].includes( name )
			),
		beforeSend: prepareErrorEvent,
	} );
	return Sentry;
}

let sentry: ReturnType< typeof initSentry > | undefined;

/** Where a reported error happened. */
interface ErrorOrigin {
	tags?: Record< string, string >;
	// The W3C `traceparent` of the request that failed, so the report joins its caller's trace.
	traceparent?: string;
}

// A W3C `traceparent` as Sentry's `sentry-trace`: the trace, the parent span, and whether it
// is sampled. `sentryTraceFromTraceparent` does this from @sentry/core 11.23. The format has no
// version `ff`, and no trace or span whose id is all zeros.
function toSentryTrace( traceparent?: string ): string | undefined {
	const match =
		/^(?!ff)[\da-f]{2}-(?!0{32})([\da-f]{32})-(?!0{16})([\da-f]{16})-([\da-f]{2})$/.exec(
			traceparent ?? ''
		);
	return match ? `${ match[ 1 ] }-${ match[ 2 ] }-${ parseInt( match[ 3 ], 16 ) & 1 }` : undefined;
}

async function reportError(
	error: unknown,
	isCrash = false,
	{ tags = {}, traceparent }: ErrorOrigin = {}
): Promise< void > {
	try {
		const sdk = await ( sentry ??= initSentry() );
		if ( sdk ) {
			const capture = () =>
				sdk.captureException(
					error,
					isCrash ? { mechanism: { type: 'auto.node', handled: false } } : undefined
				);
			const sentryTrace = toSentryTrace( traceparent );
			sdk.withScope( ( scope ) => {
				scope.setTags( tags );
				if ( sentryTrace ) {
					sdk.continueTrace( { sentryTrace, baggage: undefined }, capture );
				} else {
					capture();
				}
			} );
			await sdk.flush( 2000 );
		}
	} catch {
		// A telemetry failure must not mask the original error.
	}
}

export function setupErrorReporting(): void {
	if ( __ENABLE_CLI_TELEMETRY__ ) {
		// Shared code can still report errors when the desktop host reports command failures.
		setErrorReporter( ( error ) => void reportError( error ) );
	}
}

/** Reports why a command failed, unless the app that started it does. */
export function reportCommandFailure( error: unknown, isCrash = false ): Promise< void > | void {
	if ( __ENABLE_CLI_TELEMETRY__ && ! hostReportsFailures ) {
		return reportError( error, isCrash );
	}
}

/** Reports an error that a long-running command caught and carried on from. */
export function reportHandledError( error: unknown, origin: ErrorOrigin ): void {
	if ( __ENABLE_CLI_TELEMETRY__ ) {
		void reportError( error, false, origin );
	}
}
