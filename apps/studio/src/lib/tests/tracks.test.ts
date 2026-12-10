/**
 * @vitest-environment node
 */
import { app } from 'electron';
import { isTestEnvironment } from '@studio/common/lib/analytics-environment';
import { isAutomatticianFromToken } from '@studio/common/lib/auth-token';
import { identifyTracksEvent, isAnalyticsOptedOut } from '@studio/common/lib/install';
import {
	__recordTracksEvent,
	TRACKS_EVENTS,
	type TracksProps,
	type TracksEventName,
} from '@studio/common/lib/record-tracks-event';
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
vi.mock( '@studio/common/lib/auth-token', () => ( { isAutomatticianFromToken: vi.fn() } ) );
vi.mock( '@studio/common/lib/analytics-environment', async ( importActual ) => ( {
	...( await importActual< typeof import('@studio/common/lib/analytics-environment') >() ),
	isTestEnvironment: vi.fn(),
} ) );

const mockRecord = vi.mocked( __recordTracksEvent );
const mockIdentify = vi.mocked( identifyTracksEvent );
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

it.each( [
	TRACKS_EVENTS.ACCOUNT_PROMPT_VIEWED,
	TRACKS_EVENTS.ONBOARDING_VIEWED,
	TRACKS_EVENTS.WPCOM_AUTH_STARTED,
	TRACKS_EVENTS.WPCOM_AUTH_CANCELLED,
	TRACKS_EVENTS.WPCOM_AUTH_LAUNCH_FAILED,
	TRACKS_EVENTS.ACCOUNT_JOURNEY_COMPLETED,
	TRACKS_EVENTS.WPCOM_AUTH,
	TRACKS_EVENTS.ONBOARDING_COMPLETE,
	TRACKS_EVENTS.CODE_MESSAGE_SENT,
	TRACKS_EVENTS.CODE_TURN_COMPLETED,
] )( 'opt-out suppresses account/turn event %s', async ( name ) => {
	mockOptedOut.mockResolvedValue( true );
	await recordTracksEvent( name );
	expect( mockRecord ).not.toHaveBeenCalled();
	expect( mockIdentify ).not.toHaveBeenCalled();
} );

describe.each( [
	[ TRACKS_EVENTS.BLUEPRINT_VIEWED, { blueprint_slug: 'substrata', use_case: 'blog' } ],
	[ TRACKS_EVENTS.BLUEPRINT_USE_CASE_FILTER_CHANGED, { use_case: 'all' } ],
	[
		TRACKS_EVENTS.BLUEPRINT_PREVIEW_IN_BROWSER,
		{ blueprint_slug: 'substrata', placement: 'add_site_blueprint_details' },
	],
	[
		TRACKS_EVENTS.BLUEPRINT_CREATE_SITE_INTENT,
		{ blueprint_slug: 'substrata', placement: 'add_site_blueprint_details' },
	],
	[ TRACKS_EVENTS.BLANK_SITE_SELECTED, { placement: 'add_site_blueprint_gallery' } ],
	[
		TRACKS_EVENTS.RESPONSIVE_PREVIEW_CHANGED,
		{
			action: 'manual_resize',
			preset_category: 'custom',
			width_bucket: 'under_600',
			height_bucket: '600_to_1023',
		},
	],
] satisfies [ TracksEventName, TracksProps ][] )( 'UI event %s', ( event, props ) => {
	it( 'does not send or create an install identity when opted out', async () => {
		mockOptedOut.mockResolvedValue( true );
		await recordTracksEvent( event, props );
		expect( mockRecord ).not.toHaveBeenCalled();
		expect( mockIdentify ).not.toHaveBeenCalled();
	} );
	it.each( [ 'IS_DEV_BUILD', 'CI' ] )(
		'does not send when %s disables tracking',
		async ( gate ) => {
			process.env[ gate ] = 'true';
			await recordTracksEvent( event, props );
			expect( mockRecord ).not.toHaveBeenCalled();
			expect( mockIdentify ).not.toHaveBeenCalled();
		}
	);
	it( 'sends once with anonymous identity, common props and the original action props', async () => {
		mockOptedOut.mockResolvedValue( false );
		await recordTracksEvent( event, props );
		expect( mockRecord ).toHaveBeenCalledExactlyOnceWith(
			event,
			{ type: 'anon', id: 'install-uuid' },
			{
				...props,
				platform: process.platform,
				arch: process.arch,
				is_a11n: false,
				is_test: false,
				app_version: '9.9.9',
				channel: 'studio-ui',
				ui_version: 'v2',
			}
		);
	} );
} );

it( 'keeps workspace layout telemetry silent when opted out', async () => {
	mockOptedOut.mockResolvedValue( true );
	await recordTracksEvent( TRACKS_EVENTS.WORKSPACE_LAYOUT_CHANGED, { layout: 'panel' } );
	expect( mockRecord ).not.toHaveBeenCalled();
	expect( mockIdentify ).not.toHaveBeenCalled();
} );

it( 'links the account and sends the identity and props the identity resolver returns', async () => {
	mockOptedOut.mockResolvedValue( false );
	mockIdentify.mockResolvedValue( {
		identity: { type: 'wpcom:user_id', id: '12345' },
		props: { channel: 'studio-ui' },
	} );

	await recordTracksEvent( TRACKS_EVENTS.APP_LAUNCH );

	expect( mockIdentify ).toHaveBeenCalledWith(
		expect.objectContaining( { channel: 'studio-ui', app_version: '9.9.9' } ),
		{ linkAccount: true }
	);
	expect( mockRecord ).toHaveBeenCalledWith(
		TRACKS_EVENTS.APP_LAUNCH,
		{ type: 'wpcom:user_id', id: '12345' },
		{ channel: 'studio-ui' }
	);
} );
