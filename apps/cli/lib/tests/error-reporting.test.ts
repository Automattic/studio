// @vitest-environment node
import * as Sentry from '@sentry/node';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { reportHandledError } from 'cli/lib/error-reporting';

vi.mock( '@sentry/node', () => {
	const scope = { setTags: vi.fn() };
	return {
		init: vi.fn(),
		flush: vi.fn( async () => true ),
		captureException: vi.fn(),
		withScope: vi.fn( ( run: ( current: typeof scope ) => void ) => run( scope ) ),
		continueTrace: vi.fn( ( _trace: unknown, run: () => void ) => run() ),
		scope,
	};
} );
vi.mock( '@studio/common/lib/install', () => ( { readSentryUserId: () => undefined } ) );

const scope = ( Sentry as unknown as { scope: { setTags: ReturnType< typeof vi.fn > } } ).scope;

beforeEach( () => {
	vi.stubGlobal( '__ENABLE_CLI_TELEMETRY__', true );
	vi.stubGlobal( '__STUDIO_CLI_VERSION__', '2.4.0' );
	vi.stubGlobal( '__IS_PACKAGED_FOR_NPM__', false );
} );

afterEach( () => {
	vi.clearAllMocks();
	vi.unstubAllGlobals();
} );

it( 'reports a handled error with its tags, in the trace of the request that failed', async () => {
	const error = new TypeError( 'bug' );

	reportHandledError( error, {
		tags: { mcp_tool: 'site_list' },
		traceparent: '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01',
	} );

	await vi.waitFor( () =>
		expect( Sentry.captureException ).toHaveBeenCalledWith( error, undefined )
	);
	expect( scope.setTags ).toHaveBeenCalledWith( { mcp_tool: 'site_list' } );
	expect( Sentry.continueTrace ).toHaveBeenCalledWith(
		{ sentryTrace: '0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-1', baggage: undefined },
		expect.any( Function )
	);
} );

it.each( [ undefined, 'not-a-trace', '00-abc-def-01' ] )(
	'reports in a trace of its own when the request names none it can read (%s)',
	async ( traceparent ) => {
		const error = new TypeError( 'bug' );

		reportHandledError( error, { traceparent } );

		await vi.waitFor( () =>
			expect( Sentry.captureException ).toHaveBeenCalledWith( error, undefined )
		);
		expect( Sentry.continueTrace ).not.toHaveBeenCalled();
	}
);

it( 'reports nothing in a build without telemetry', async () => {
	vi.stubGlobal( '__ENABLE_CLI_TELEMETRY__', false );

	reportHandledError( new TypeError( 'bug' ), {} );

	await new Promise( ( resolve ) => setImmediate( resolve ) );
	expect( Sentry.captureException ).not.toHaveBeenCalled();
} );
