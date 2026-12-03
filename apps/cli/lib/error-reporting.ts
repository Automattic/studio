import { isAutomatedRun } from '@studio/common/lib/analytics-environment';
import { SENTRY_DSN } from '@studio/common/constants';
import {
	HOST_REPORTS_CLI_ERRORS_ENV,
	prepareErrorEvent,
	setErrorReporter,
} from '@studio/common/lib/error-reporting';
import { getSentryReleaseInfo } from '@studio/common/lib/sentry-release';
import yargsParser from 'yargs-parser';

const hostReportsFailures = process.env[ HOST_REPORTS_CLI_ERRORS_ENV ] === '1';

async function initSentry() {
	const { sentryRelease, isDevEnvironment } = getSentryReleaseInfo( __STUDIO_CLI_VERSION__ );
	if (
		isDevEnvironment ||
		isAutomatedRun() ||
		yargsParser( process.argv.slice( 2 ), { boolean: [ 'avoid-telemetry' ] } ).avoidTelemetry
	) {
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

async function reportError( error: unknown, isCrash = false ): Promise< void > {
	try {
		const sdk = await ( sentry ??= initSentry() );
		if ( sdk ) {
			sdk.captureException(
				error,
				isCrash ? { mechanism: { type: 'auto.node', handled: false } } : undefined
			);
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
