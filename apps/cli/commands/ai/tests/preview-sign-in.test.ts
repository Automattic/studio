import { openLiveSite } from '@studio/common/sites/remote-sites';
import { runCommand } from '../preview-sign-in';
import type { LiveSiteAccess } from '@studio/providers';

vi.mock( '@studio/common/sites/remote-sites' );
vi.mock( '@studio/providers/services', () => ( {
	getProviderServices: ( id: string ) => ( { id } ),
} ) );

const session = {
	url: 'https://example.wpcomstaging.com/',
	cookies: [
		{
			name: 'wordpress_logged_in_abc',
			value: 'admin|1|token|hash',
			path: '/',
			expiration: 1_800_000_000,
		},
	],
};

afterEach( () => {
	vi.mocked( openLiveSite ).mockReset();
} );

it( 'returns null when the site cannot be opened over SSH', async () => {
	vi.mocked( openLiveSite ).mockResolvedValue( undefined );
	await expect( runCommand( 'wpcom:42' ) ).resolves.toBeNull();
	expect( openLiveSite ).toHaveBeenCalledWith( { id: 'wpcom' }, '42' );
} );

it( 'mints preview cookies and closes the live site', async () => {
	const live = {
		wpCli: vi.fn().mockResolvedValue( {
			exitCode: 0,
			stdout: JSON.stringify( session ),
			stderr: '',
		} ),
		close: vi.fn().mockResolvedValue( undefined ),
	} as unknown as LiveSiteAccess;
	vi.mocked( openLiveSite ).mockResolvedValue( live );

	await expect( runCommand( 'wpcom:42' ) ).resolves.toEqual( session );
	expect( live.close ).toHaveBeenCalledOnce();
} );
