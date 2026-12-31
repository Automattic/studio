/**
 * @vitest-environment node
 */
import { app } from 'electron';
import { isTestEnvironment } from '@studio/common/lib/analytics-environment';
import { isAutomatticianFromToken } from '@studio/common/lib/auth-token';
import { getActivationTracksProps } from '@studio/common/lib/first-launch';
import { identifyTracksEvent, isAnalyticsOptedOut } from '@studio/common/lib/install';
import { __recordTracksEvent, TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { vi } from 'vitest';
import { recordTracksEvent } from '../tracks';

const electronApp = vi.hoisted( () => ( { isPackaged: true } ) );

vi.mock( import( 'electron' ), async ( importActual ) => {
	const actual = await importActual();
	return {
		...actual,
		app: {
			...actual.app,
			getVersion: vi.fn( () => '9.9.9' ),
			get isPackaged() {
				return electronApp.isPackaged;
			},
		},
	};
} );
vi.mock( '@studio/common/lib/record-tracks-event', async ( importActual ) => {
	const actual = await importActual< typeof import('@studio/common/lib/record-tracks-event') >();
	return { ...actual, __recordTracksEvent: vi.fn() };
} );
vi.mock( '@studio/common/lib/install', () => ( {
	identifyTracksEvent: vi.fn(),
	isAnalyticsOptedOut: vi.fn(),
} ) );
vi.mock( '@studio/common/lib/first-launch', () => ( {
	getActivationTracksProps: vi.fn( async () => ( {} ) ),
} ) );
vi.mock( '@studio/common/lib/auth-token', () => ( { isAutomatticianFromToken: vi.fn() } ) );
vi.mock( '@studio/common/lib/analytics-environment', async ( importActual ) => ( {
	...( await importActual< typeof import('@studio/common/lib/analytics-environment') >() ),
	isTestEnvironment: vi.fn(),
} ) );

const mockRecord = vi.mocked( __recordTracksEvent );
const mockIdentify = vi.mocked( identifyTracksEvent );
const mockActivationProps = vi.mocked( getActivationTracksProps );
const mockOptedOut = vi.mocked( isAnalyticsOptedOut );
const mockIsA11n = vi.mocked( isAutomatticianFromToken );
const mockIsTestEnvironment = vi.mocked( isTestEnvironment );

const originalEnv = { ...process.env };

beforeEach( () => {
	vi.clearAllMocks();
	mockIdentify.mockImplementation( async ( props ) => ( {
		identity: { type: 'anon', id: 'install-uuid' },
		props,
	} ) );
	mockActivationProps.mockResolvedValue( {} );
	mockIsA11n.mockResolvedValue( false );
	mockIsTestEnvironment.mockReturnValue( false );
	vi.mocked( app.getVersion ).mockReturnValue( '9.9.9' );
	electronApp.isPackaged = true;
	// Cleared so the "sends when opted in" assertions don't depend on the suite running in a dev build.
	delete process.env.IS_DEV_BUILD;
} );

afterEach( () => {
	process.env = { ...originalEnv };
} );

it( 'does not send from a dev build (IS_DEV_BUILD set)', async () => {
	mockOptedOut.mockResolvedValue( false );
	process.env.IS_DEV_BUILD = 'true';

	await recordTracksEvent( TRACKS_EVENTS.APP_LAUNCH );

	expect( mockRecord ).not.toHaveBeenCalled();
	expect( mockOptedOut ).not.toHaveBeenCalled();
} );

it( 'does not send from an unpackaged app', async () => {
	mockOptedOut.mockResolvedValue( false );
	electronApp.isPackaged = false;

	await recordTracksEvent( TRACKS_EVENTS.APP_LAUNCH );

	expect( mockRecord ).not.toHaveBeenCalled();
	expect( mockOptedOut ).not.toHaveBeenCalled();
} );

it( 'does not send when opted out', async () => {
	mockOptedOut.mockResolvedValue( true );

	await recordTracksEvent( TRACKS_EVENTS.APP_LAUNCH );

	expect( mockRecord ).not.toHaveBeenCalled();
	expect( mockIdentify ).not.toHaveBeenCalled();
} );

it( 'attaches channel and ui_version from commonProps without a call-site opt-in', async () => {
	mockOptedOut.mockResolvedValue( false );
	mockIsA11n.mockResolvedValue( true );

	await recordTracksEvent( TRACKS_EVENTS.APP_LAUNCH, { is_first_launch: true } );

	expect( mockIdentify ).toHaveBeenCalledTimes( 1 );
	expect( mockRecord ).toHaveBeenCalledWith(
		TRACKS_EVENTS.APP_LAUNCH,
		{ type: 'anon', id: 'install-uuid' },
		expect.objectContaining( {
			platform: process.platform,
			arch: process.arch,
			app_version: '9.9.9',
			is_a11n: true,
			is_test: false,
			channel: 'studio-ui',
			ui_version: 'v2',
			is_first_launch: true,
		} )
	);
} );

it( 'marks events from a test environment as is_test, whatever the caller passes', async () => {
	mockOptedOut.mockResolvedValue( false );
	mockIsTestEnvironment.mockReturnValue( true );

	await recordTracksEvent( TRACKS_EVENTS.APP_LAUNCH, { is_test: false } );

	expect( mockRecord.mock.calls[ 0 ][ 2 ] ).toMatchObject( { is_test: true } );
} );

it( 'adds the first-launch bucket to activation events and never the install id once signed in', async () => {
	mockOptedOut.mockResolvedValue( false );
	mockActivationProps.mockResolvedValue( {
		days_since_first_launch_bucket: '0',
		within_7d_of_first_launch: true,
	} );
	mockIdentify.mockImplementation( async ( props ) => ( {
		identity: { type: 'wpcom:user_id', id: '12345' },
		props,
	} ) );

	await recordTracksEvent( TRACKS_EVENTS.SYNC_PUSH, { success: true } );

	expect( mockIdentify ).toHaveBeenCalledWith(
		expect.objectContaining( {
			days_since_first_launch_bucket: '0',
			within_7d_of_first_launch: true,
		} )
	);
	expect( mockRecord ).toHaveBeenCalledWith(
		TRACKS_EVENTS.SYNC_PUSH,
		{ type: 'wpcom:user_id', id: '12345' },
		expect.objectContaining( {
			days_since_first_launch_bucket: '0',
			within_7d_of_first_launch: true,
		} )
	);
	expect( JSON.stringify( mockRecord.mock.calls[ 0 ] ) ).not.toContain( 'install-uuid' );
} );

it( 'links the account and sends the identity and props the identity resolver returns', async () => {
	mockOptedOut.mockResolvedValue( false );
	mockIdentify.mockResolvedValue( {
		identity: { type: 'wpcom:user_id', id: '12345' },
		props: { channel: 'studio-ui' },
	} );

	await recordTracksEvent( TRACKS_EVENTS.APP_LAUNCH );

	expect( mockIdentify ).toHaveBeenCalledWith(
		expect.objectContaining( { channel: 'studio-ui', app_version: '9.9.9' } )
	);
	expect( mockRecord ).toHaveBeenCalledWith(
		TRACKS_EVENTS.APP_LAUNCH,
		{ type: 'wpcom:user_id', id: '12345' },
		{ channel: 'studio-ui' }
	);
} );
