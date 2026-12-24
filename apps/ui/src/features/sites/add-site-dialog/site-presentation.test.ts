import { describe, expect, it } from 'vitest';
import { presentRemoteSites } from './site-presentation';
import type { SyncSite } from '@/data/core';

function remoteSite( id: number, overrides: Partial< SyncSite > = {} ): SyncSite {
	return {
		id,
		localSiteId: '',
		name: `Site ${ id }`,
		url: `https://site-${ id }.example.com`,
		isStaging: false,
		isPressable: false,
		syncSupport: 'syncable',
		lastPullTimestamp: null,
		lastPushTimestamp: null,
		...overrides,
	};
}

describe( 'remote site presentation', () => {
	it( 'retains connected sites and separates unsupported sites', () => {
		const remoteSites = [
			remoteSite( 1 ),
			remoteSite( 2, { syncSupport: 'already-connected' } ),
			remoteSite( 3, { syncSupport: 'needs-upgrade' } ),
			remoteSite( 4, { syncSupport: 'missing-permissions' } ),
		];

		expect( presentRemoteSites( remoteSites ) ).toMatchObject( [
			{ site: { id: 1 }, group: 'available' },
			{ site: { id: 2 }, group: 'unavailable' },
			{ site: { id: 3 }, group: 'needs-upgrade' },
			{ site: { id: 4 }, group: 'unavailable' },
		] );
	} );
} );
