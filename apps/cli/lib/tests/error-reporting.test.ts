// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { reportHandledError } from 'cli/lib/error-reporting';

// A stand-in for the SDK that keeps what a report would carry: the tags of the scope and the
// trace it was captured in.
const sdk = vi.hoisted( () => ( {
	options: undefined as Record< string, unknown > | undefined,
	reports: [] as { error: unknown; tags?: object; trace?: string }[],
	tags: undefined as object | undefined,
	trace: undefined as string | undefined,
} ) );

vi.mock( '@sentry/node', () => ( {
	init: ( options: Record< string, unknown > ) => {
		sdk.options = options;
	},
	flush: async () => true,
	captureException: ( error: unknown ) => {
		sdk.reports.push( { error, tags: sdk.tags, trace: sdk.trace } );
	},
	withScope: ( run: ( scope: { setTags: ( tags: object ) => void } ) => void ) => {
		try {
			run( { setTags: ( tags ) => ( sdk.tags = tags ) } );
		} finally {
			sdk.tags = undefined;
		}
	},
	continueTrace: ( { sentryTrace }: { sentryTrace: string }, run: () => void ) => {
		sdk.trace = sentryTrace;
		try {
			run();
		} finally {
			sdk.trace = undefined;
		}
	},
} ) );
vi.mock( '@studio/common/lib/install', () => ( { readSentryUserId: () => undefined } ) );

beforeEach( () => {
	vi.stubGlobal( '__ENABLE_CLI_TELEMETRY__', true );
	vi.stubGlobal( '__STUDIO_CLI_VERSION__', '2.4.0' );
	vi.stubGlobal( '__IS_PACKAGED_FOR_NPM__', false );
} );

afterEach( () => {
	sdk.reports = [];
	vi.unstubAllGlobals();
} );

it( 'reports a handled error with its tags, in the trace of the request that failed', async () => {
	const error = new TypeError( 'bug' );

	reportHandledError( error, {
		tags: { mcp_tool: 'site_list' },
		traceparent: '00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01',
	} );

	await vi.waitFor( () =>
		expect( sdk.reports ).toEqual( [
			{
				error,
				tags: { mcp_tool: 'site_list' },
				trace: '0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-1',
			},
		] )
	);
} );

it.each( [
	undefined,
	'not-a-trace',
	'00-abc-def-01',
	'ff-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01',
	'00-00000000000000000000000000000000-b7ad6b7169203331-01',
	'00-0af7651916cd43dd8448eb211c80319c-0000000000000000-01',
] )(
	'reports in a trace of its own when the request names none it can read (%s)',
	async ( traceparent ) => {
		const error = new TypeError( 'bug' );

		reportHandledError( error, { traceparent } );

		await vi.waitFor( () =>
			expect( sdk.reports ).toEqual( [ { error, tags: {}, trace: undefined } ] )
		);
	}
);

it( 'keeps no breadcrumbs, which would put what a long-running command did into its reports', async () => {
	reportHandledError( new TypeError( 'bug' ), {} );

	await vi.waitFor( () => expect( sdk.reports ).toHaveLength( 1 ) );
	expect( sdk.options ).toMatchObject( { maxBreadcrumbs: 0 } );
} );

it( 'reports nothing in a build without telemetry', async () => {
	vi.stubGlobal( '__ENABLE_CLI_TELEMETRY__', false );

	reportHandledError( new TypeError( 'bug' ), {} );

	await new Promise( ( resolve ) => setImmediate( resolve ) );
	expect( sdk.reports ).toEqual( [] );
} );
