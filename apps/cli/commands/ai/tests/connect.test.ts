import { openLiveSite } from '@studio/common/sites/remote-sites';
import { requireAuthToken } from 'cli/lib/wpcom-auth';
import { runCommand } from '../connect';
import type { LiveSiteAccess } from '@studio/providers';

vi.mock( '@studio/common/sites/remote-sites' );
vi.mock( '@studio/providers/services', () => ( {
	getProviderServices: ( id: string ) => ( { id } ),
} ) );
vi.mock( 'cli/lib/wpcom-auth' );

it( 'opens the site and closes it, leaving its connection for the next turn', async () => {
	const live = { close: vi.fn() } as unknown as LiveSiteAccess;
	vi.mocked( openLiveSite ).mockResolvedValue( live );
	expect( await runCommand( 'wpcom:123' ) ).toBe( true );
	expect( requireAuthToken ).toHaveBeenCalled();
	expect( openLiveSite ).toHaveBeenCalledWith( { id: 'wpcom' }, '123', {
		onConnecting: undefined,
	} );
	expect( live.close ).toHaveBeenCalled();
} );

it( 'reports a site Studio can’t reach on its server', async () => {
	vi.mocked( openLiveSite ).mockResolvedValue( undefined );
	expect( await runCommand( 'wpcom:123' ) ).toBe( false );
} );
