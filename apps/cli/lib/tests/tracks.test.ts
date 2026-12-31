import { isTestEnvironment } from '@studio/common/lib/analytics-environment';
import { isAutomatticianFromToken } from '@studio/common/lib/auth-token';
import { getActivationTracksProps } from '@studio/common/lib/first-launch';
import { identifyTracksEvent, isAnalyticsOptedOut } from '@studio/common/lib/install';
import { __recordTracksEvent, TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { vi } from 'vitest';
import { getTracksOrigin, recordTracksEvent, withTracksProps } from 'cli/lib/tracks';

vi.mock( '@studio/common/lib/record-tracks-event', async ( importActual ) => {
	const actual = await importActual< typeof import('@studio/common/lib/record-tracks-event') >();
	return { ...actual, __recordTracksEvent: vi.fn() };
} );
vi.mock( '@studio/common/lib/install' );
vi.mock( '@studio/common/lib/first-launch', () => ( {
	getActivationTracksProps: vi.fn( async () => ( {} ) ),
} ) );
vi.mock( '@studio/common/lib/analytics-environment', async ( importActual ) => ( {
	...( await importActual< typeof import('@studio/common/lib/analytics-environment') >() ),
	isTestEnvironment: vi.fn(),
} ) );
vi.mock( '@studio/common/lib/auth-token' );

const mockRecord = vi.mocked( __recordTracksEvent );
const mockIdentify = vi.mocked( identifyTracksEvent );
const mockActivationProps = vi.mocked( getActivationTracksProps );
const mockOptedOut = vi.mocked( isAnalyticsOptedOut );
const mockIsA11n = vi.mocked( isAutomatticianFromToken );
const mockIsTestEnvironment = vi.mocked( isTestEnvironment );

const originalEnv = { ...process.env };

beforeEach( () => {
	vi.clearAllMocks();
	vi.stubGlobal( '__ENABLE_CLI_TELEMETRY__', true );
	vi.stubGlobal( '__STUDIO_CLI_VERSION__', '2.3.4' );
	mockIdentify.mockImplementation( async ( props ) => ( {
		identity: { type: 'anon', id: 'install-uuid' },
		props,
	} ) );
	mockActivationProps.mockResolvedValue( {} );
	mockIsA11n.mockResolvedValue( false );
	mockOptedOut.mockResolvedValue( false );
	mockIsTestEnvironment.mockReturnValue( false );
} );

afterEach( () => {
	vi.unstubAllGlobals();
	process.env = { ...originalEnv };
} );

describe( 'getTracksOrigin', () => {
	afterEach( () => {
		delete process.env.STUDIO_TRACKS_ORIGIN;
	} );

	it( 'defaults to studio-cli with no ui_version when the env is absent', () => {
		delete process.env.STUDIO_TRACKS_ORIGIN;
		expect( getTracksOrigin() ).toEqual( { channel: 'studio-cli' } );
	} );

	it( 'resolves studio-ui:v1', () => {
		process.env.STUDIO_TRACKS_ORIGIN = 'studio-ui:v1';
		expect( getTracksOrigin() ).toEqual( { channel: 'studio-ui', ui_version: 'v1' } );
	} );

	it( 'resolves studio-browser:v2, the value `studio ui` sets', () => {
		process.env.STUDIO_TRACKS_ORIGIN = 'studio-browser:v2';
		expect( getTracksOrigin() ).toEqual( { channel: 'studio-browser', ui_version: 'v2' } );
	} );

	it( 'defaults the ui_version to v1 when the origin carries no version', () => {
		process.env.STUDIO_TRACKS_ORIGIN = 'studio-browser';
		expect( getTracksOrigin() ).toEqual( { channel: 'studio-browser', ui_version: 'v1' } );
	} );

	it( 'resolves studio-mcp with the agent app and the plugin that started it', () => {
		process.env.STUDIO_TRACKS_ORIGIN = 'studio-mcp';
		process.env.STUDIO_MCP_CLIENT = 'codex-mcp-client';
		process.env.STUDIO_PLUGIN_ID = 'wp-studio@studio';
		process.env.STUDIO_PLUGIN_VERSION = '0.1.0';
		expect( getTracksOrigin() ).toStrictEqual( {
			channel: 'studio-mcp',
			mcp_client: 'codex-mcp-client',
			plugin: 'wp-studio@studio',
			plugin_version: '0.1.0',
		} );
	} );

	it( 'resolves studio-mcp without plugin properties when the server was configured by hand', () => {
		process.env.STUDIO_TRACKS_ORIGIN = 'studio-mcp';
		process.env.STUDIO_MCP_CLIENT = 'claude-code';
		delete process.env.STUDIO_PLUGIN_ID;
		delete process.env.STUDIO_PLUGIN_VERSION;
		expect( getTracksOrigin() ).toEqual( { channel: 'studio-mcp', mcp_client: 'claude-code' } );
	} );

	it( 'falls back to studio-cli for an unknown channel', () => {
		process.env.STUDIO_TRACKS_ORIGIN = 'studio-desktop:v2';
		expect( getTracksOrigin() ).toEqual( { channel: 'studio-cli' } );
	} );

	it( 'never reports a ui_version for studio-cli', () => {
		process.env.STUDIO_TRACKS_ORIGIN = 'studio-cli:v2';
		expect( getTracksOrigin() ).toEqual( { channel: 'studio-cli' } );
	} );
} );

describe( 'recordTracksEvent', () => {
	it( 'does not send when the build-time telemetry flag is off', async () => {
		vi.stubGlobal( '__ENABLE_CLI_TELEMETRY__', false );
		delete process.env.STUDIO_FORCE_CLI_TELEMETRY;
		process.env.NODE_ENV = 'production';

		await recordTracksEvent( TRACKS_EVENTS.SITE_START, { channel: 'studio-cli' } );

		expect( mockRecord ).not.toHaveBeenCalled();
		expect( mockOptedOut ).not.toHaveBeenCalled();
	} );

	it( 'STUDIO_FORCE_CLI_TELEMETRY overrides the build-time flag being off', async () => {
		vi.stubGlobal( '__ENABLE_CLI_TELEMETRY__', false );
		process.env.STUDIO_FORCE_CLI_TELEMETRY = '1';

		await recordTracksEvent( TRACKS_EVENTS.SITE_START, { channel: 'studio-cli' } );

		expect( mockRecord ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'proceeds in development so CLI events log during npm start', async () => {
		vi.stubGlobal( '__ENABLE_CLI_TELEMETRY__', false );
		delete process.env.STUDIO_FORCE_CLI_TELEMETRY;
		process.env.NODE_ENV = 'development';

		await recordTracksEvent( TRACKS_EVENTS.SITE_START, { channel: 'studio-cli' } );

		expect( mockRecord ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'opt-out still wins in development', async () => {
		vi.stubGlobal( '__ENABLE_CLI_TELEMETRY__', false );
		delete process.env.STUDIO_FORCE_CLI_TELEMETRY;
		process.env.NODE_ENV = 'development';
		mockOptedOut.mockResolvedValue( true );

		await recordTracksEvent( TRACKS_EVENTS.SITE_START, { channel: 'studio-cli' } );

		expect( mockRecord ).not.toHaveBeenCalled();
	} );

	it( 'does not send when opted out', async () => {
		mockOptedOut.mockResolvedValue( true );

		await recordTracksEvent( TRACKS_EVENTS.SITE_START, { channel: 'studio-cli' } );

		expect( mockRecord ).not.toHaveBeenCalled();
		expect( mockIdentify ).not.toHaveBeenCalled();
	} );

	it( 'sends with anonymous identity and common props when enabled and opted in', async () => {
		await recordTracksEvent( TRACKS_EVENTS.SITE_START );

		expect( mockRecord ).toHaveBeenCalledWith(
			TRACKS_EVENTS.SITE_START,
			{ type: 'anon', id: 'install-uuid' },
			expect.objectContaining( {
				platform: process.platform,
				arch: process.arch,
				app_version: '2.3.4',
				is_a11n: false,
				is_test: false,
				channel: 'studio-cli',
			} )
		);
	} );

	it( 'marks events from a test environment as is_test, whatever the caller passes', async () => {
		mockIsTestEnvironment.mockReturnValue( true );

		await recordTracksEvent( TRACKS_EVENTS.SITE_START, { is_test: false } );

		expect( mockRecord.mock.calls[ 0 ][ 2 ] ).toMatchObject( { is_test: true } );
	} );

	it( 'marks events a developer forced from a dev build as is_test', async () => {
		vi.stubGlobal( '__ENABLE_CLI_TELEMETRY__', false );
		process.env.STUDIO_FORCE_CLI_TELEMETRY = '1';

		await recordTracksEvent( TRACKS_EVENTS.SITE_START );

		expect( mockRecord.mock.calls[ 0 ][ 2 ] ).toMatchObject( { is_test: true } );
	} );

	it( 'adds the props of the scope the event is recorded in, and only there', async () => {
		const identity = { ai_session_id: 'session-1', agent_name: 'pi', client: 'studio-code' };

		await withTracksProps( identity, async () => {
			await Promise.resolve();
			await recordTracksEvent( TRACKS_EVENTS.PREVIEW_SITE_CREATE, { success: true } );
		} );
		await withTracksProps( undefined, () => recordTracksEvent( TRACKS_EVENTS.SITE_START ) );
		await recordTracksEvent( TRACKS_EVENTS.SITE_START );

		expect( mockRecord.mock.calls[ 0 ][ 2 ] ).toMatchObject( { ...identity, success: true } );
		expect( mockRecord.mock.calls[ 1 ][ 2 ] ).not.toHaveProperty( 'ai_session_id' );
		expect( mockRecord.mock.calls[ 2 ][ 2 ] ).not.toHaveProperty( 'ai_session_id' );
	} );

	// Every CLI event carries the origin, so a caller can't leave out `channel` by forgetting to add
	// it, or label an event with an origin it doesn't have.
	it.each( [
		[ 'studio-ui:v2', {}, { channel: 'studio-ui', ui_version: 'v2' } ],
		[ 'studio-mcp', {}, { channel: 'studio-mcp', mcp_client: 'claude-code' } ],
		[ 'studio-ui:v2', { channel: 'studio-browser' }, { channel: 'studio-ui', ui_version: 'v2' } ],
	] )(
		'records the %s origin whatever the caller passes (%o)',
		async ( origin, props, expected ) => {
			process.env.STUDIO_TRACKS_ORIGIN = origin;
			process.env.STUDIO_MCP_CLIENT = 'claude-code';

			await recordTracksEvent( TRACKS_EVENTS.SITE_START, props );

			expect( mockRecord.mock.calls[ 0 ][ 2 ] ).toMatchObject( expected );
		}
	);
} );

it( 'adds the first-launch bucket to activation events and never the install id once signed in', async () => {
	mockActivationProps.mockImplementation( async ( event ) =>
		event === TRACKS_EVENTS.PREVIEW_SITE_CREATE ||
		event === TRACKS_EVENTS.SYNC_PUSH ||
		event === TRACKS_EVENTS.SITE_EXPORT
			? {
					days_since_first_launch_bucket: '1-7',
					within_7d_of_first_launch: true,
			  }
			: {}
	);
	mockIdentify.mockImplementation( async ( props ) => ( {
		identity: { type: 'wpcom:user_id', id: '12345' },
		props: { ...props, site_id: 'account-scoped' },
	} ) );

	await recordTracksEvent( TRACKS_EVENTS.PREVIEW_SITE_CREATE, {
		success: true,
		site_id: 'site-uuid',
	} );
	await recordTracksEvent( TRACKS_EVENTS.SYNC_PUSH, { success: true, site_id: 'site-uuid' } );
	await recordTracksEvent( TRACKS_EVENTS.SITE_EXPORT, { success: true, site_id: 'site-uuid' } );
	await recordTracksEvent( TRACKS_EVENTS.SITE_START );

	expect( mockActivationProps ).toHaveBeenCalledWith( TRACKS_EVENTS.PREVIEW_SITE_CREATE );
	expect( mockActivationProps ).toHaveBeenCalledWith( TRACKS_EVENTS.SYNC_PUSH );
	expect( mockActivationProps ).toHaveBeenCalledWith( TRACKS_EVENTS.SITE_EXPORT );
	for ( const call of mockRecord.mock.calls.slice( 0, 3 ) ) {
		expect( call[ 1 ] ).toEqual( { type: 'wpcom:user_id', id: '12345' } );
		expect( call[ 2 ] ).toMatchObject( {
			days_since_first_launch_bucket: '1-7',
			within_7d_of_first_launch: true,
		} );
		expect( JSON.stringify( call ) ).not.toContain( 'install-uuid' );
		expect( call[ 2 ] ).not.toHaveProperty( 'firstLaunchAt' );
		expect( call[ 2 ] ).not.toHaveProperty( 'analyticsId' );
	}
	expect( mockRecord.mock.calls[ 3 ][ 2 ] ).not.toHaveProperty( 'days_since_first_launch_bucket' );
} );

it( 'sends the identity and props the identity resolver returns', async () => {
	process.env.STUDIO_TRACKS_ORIGIN = 'studio-browser:v2';
	mockIdentify.mockResolvedValue( {
		identity: { type: 'wpcom:user_id', id: '12345' },
		props: { site_id: 'account-scoped' },
	} );

	await recordTracksEvent( TRACKS_EVENTS.SITE_START, { site_id: 'site-uuid' } );

	expect( mockIdentify ).toHaveBeenCalledWith(
		expect.objectContaining( { site_id: 'site-uuid', app_version: '2.3.4' } )
	);
	expect( mockRecord ).toHaveBeenCalledWith(
		TRACKS_EVENTS.SITE_START,
		{ type: 'wpcom:user_id', id: '12345' },
		{ site_id: 'account-scoped' }
	);
} );
