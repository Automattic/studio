import { getPreviewLaunch, runCommand } from 'cli/commands/preview/launch';
import { openBrowser } from 'cli/lib/browser';
import { wpcomPreviews } from 'cli/lib/preview-sites';
import { getSnapshotsFromConfig } from 'cli/lib/snapshots';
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
	it( 'opens checkout for the preview', async () => {
		vi.mocked( wpcomPreviews.list ).mockResolvedValue( [
			{ id: 7, name: '', url: '', launchUrl },
		] );

		await expect( runCommand( 'preview.wpcomstaging.com', new Logger() ) ).resolves.toBe(
			launchUrl
		);

		expect( openBrowser ).toHaveBeenCalledWith( launchUrl );
	} );

	it( 'opens nothing when the preview has no checkout', async () => {
		vi.mocked( wpcomPreviews.list ).mockResolvedValue( [] );

		await expect( runCommand( 'preview.wpcomstaging.com', new Logger() ) ).rejects.toMatchObject( {
			code: 'not_launchable',
		} );

		expect( openBrowser ).not.toHaveBeenCalled();
	} );
} );
