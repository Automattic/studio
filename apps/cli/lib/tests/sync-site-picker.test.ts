import { expect, it, vi } from 'vitest';
import { search } from 'cli/lib/prompts';
import { pickSyncSite } from 'cli/lib/sync-site-picker';
import type { SyncSite } from '@studio/common/types/sync';

vi.mock( 'cli/lib/prompts', () => ( { search: vi.fn() } ) );

const shop: SyncSite = {
	id: 1,
	name: 'Bookstore',
	url: 'https://Shop.example.org/',
	localSiteId: '',
	isStaging: false,
	isPressable: false,
	syncSupport: 'syncable',
	lastPullTimestamp: null,
	lastPushTimestamp: null,
};

it( 'filters by site name and hostname while keeping disabled choices last', async () => {
	const signal = new AbortController().signal;
	vi.mocked( search< number > ).mockImplementationOnce( async ( { source } ) => {
		const all = await source( undefined, { signal } );
		expect( all ).toMatchObject( [ { value: 1 }, { value: 2, disabled: expect.any( String ) } ] );
		expect( await source( 'BOOK', { signal } ) ).toEqual( [ all[ 0 ] ] );
		expect( await source( 'sHOp', { signal } ) ).toEqual( all );
		expect( await source( 'https', { signal } ) ).toEqual( [] );
		expect( await source( '', { signal } ) ).toEqual( all );
		return 1;
	} );
	const other = { ...shop, id: 2, name: 'Workshop', url: 'https://other.example.org/' };
	expect( await pickSyncSite( [ { ...other, syncSupport: 'needs-upgrade' }, shop ], 'Pick' ) ).toBe(
		shop
	);
} );

it( 'uses the first site with a given ID for both search and selection', async () => {
	const signal = new AbortController().signal;
	vi.mocked( search< number > ).mockImplementationOnce( async ( { source } ) => {
		expect( await source( 'book', { signal } ) ).toHaveLength( 2 );
		expect( await source( 'renamed', { signal } ) ).toEqual( [] );
		return 1;
	} );
	const duplicate = { ...shop, name: 'Renamed' };
	expect( await pickSyncSite( [ shop, duplicate ], 'Pick' ) ).toBe( shop );
} );
