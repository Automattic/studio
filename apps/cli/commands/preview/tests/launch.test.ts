import { getSiteTracksProps } from '@studio/common/lib/site-tracks';
import { getPreviewLaunch, runCommand } from 'cli/commands/preview/launch';
import { openBrowser } from 'cli/lib/browser';
import { wpcomPreviews } from 'cli/lib/preview-sites';
import { getSnapshotsFromConfig } from 'cli/lib/snapshots';
import { recordTracksEvent, TRACKS_EVENTS } from 'cli/lib/tracks';
import { Logger } from 'cli/logger';

vi.mock( 'cli/lib/wpcom-auth', () => ( {
	requireAuthToken: vi.fn().mockResolvedValue( { id: 1, accessToken: 'token' } ),
} ) );
vi.mock( 'cli/lib/preview-sites', () => ( { wpcomPreviews: { list: vi.fn() } } ) );
vi.mock( 'cli/lib/snapshots', () => ( { getSnapshotsFromConfig: vi.fn() } ) );
vi.mock( 'cli/lib/browser', () => ( { openBrowser: vi.fn().mockResolvedValue( undefined ) } ) );
vi.mock( '@studio/common/lib/site-tracks', () => ( { getSiteTracksProps: vi.fn() } ) );
vi.mock( 'cli/lib/tracks', async ( importActual ) => ( {
	...( await importActual< typeof import('cli/lib/tracks') >() ),
	recordTracksEvent: vi.fn(),
} ) );

const launchUrl = 'https://wordpress.com/setup/launch-site?siteSlug=preview.wpcomstaging.com';
const snapshot = {
	url: 'preview.wpcomstaging.com',
	atomicSiteId: 7,
	localSiteId: 'one',
	date: 2000,
};

beforeEach( () => {
	vi.clearAllMocks();
	vi.mocked( getSnapshotsFromConfig ).mockResolvedValue( [ snapshot ] );
	vi.mocked( getSiteTracksProps ).mockResolvedValue( {
		site_id: 'b4bfb381-cbf4-4003-b3db-233bcda55f51',
		preview_id: '603537e6-95ed-4583-84c2-d2725af37d8a',
	} );
} );

describe( 'getPreviewLaunch', () => {
	it.each( [
		[ 'the link WordPress.com gives for a standing preview', { launchUrl }, launchUrl ],
		[ 'no link for a preview of changes to a live site', { liveSiteId: 9 }, null ],
		[ 'no link for a preview that was bought or ended', undefined, null ],
	] )( 'returns %s', async ( _, standing, expected ) => {
		vi.mocked( wpcomPreviews.list ).mockResolvedValue(
			standing ? [ { id: 7, name: '', url: '', ...standing } ] : []
		);
		const result = getPreviewLaunch( 'preview.wpcomstaging.com' );
		if ( expected ) {
			await expect( result ).resolves.toEqual( { snapshot, launchUrl: expected } );
		} else {
			await expect( result ).rejects.toMatchObject( { code: 'not_launchable' } );
		}
	} );
} );

describe( 'runCommand', () => {
	it( "records opening checkout for the preview's site, then opens it", async () => {
		vi.mocked( wpcomPreviews.list ).mockResolvedValue( [
			{ id: 7, name: '', url: '', launchUrl },
		] );

		await expect( runCommand( 'preview.wpcomstaging.com', new Logger() ) ).resolves.toBe(
			launchUrl
		);

		expect( getSiteTracksProps ).toHaveBeenCalledWith( { siteId: 'one' }, snapshot );
		expect( recordTracksEvent ).toHaveBeenCalledExactlyOnceWith( TRACKS_EVENTS.SYNC_PUBLISH_SITE, {
			entry_point: 'preview_launch',
			blog_id: 7,
			site_id: 'b4bfb381-cbf4-4003-b3db-233bcda55f51',
			preview_id: '603537e6-95ed-4583-84c2-d2725af37d8a',
		} );
		expect( openBrowser ).toHaveBeenCalledWith( launchUrl );
	} );

	it( 'records nothing when the preview has no checkout', async () => {
		vi.mocked( wpcomPreviews.list ).mockResolvedValue( [] );

		await expect( runCommand( 'preview.wpcomstaging.com', new Logger() ) ).rejects.toMatchObject( {
			code: 'not_launchable',
		} );

		expect( recordTracksEvent ).not.toHaveBeenCalled();
		expect( openBrowser ).not.toHaveBeenCalled();
	} );
} );
