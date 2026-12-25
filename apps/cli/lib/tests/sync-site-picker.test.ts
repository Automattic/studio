// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { search } from 'cli/lib/prompts';
import {
	findSyncSiteByIdentifier,
	getSyncSupportError,
	pickSyncSite,
} from 'cli/lib/sync-site-picker';
import { LoggerError } from 'cli/logger';
import type { SyncSite } from '@studio/common/types/sync';

vi.mock( 'cli/lib/prompts', () => ( { search: vi.fn(), select: vi.fn() } ) );

function syncSite( id: number, overrides: Partial< SyncSite > = {} ): SyncSite {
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

describe( 'getSyncSupportError', () => {
	it( 'tells the user to activate hosting features for a needs-transfer site', () => {
		const error = getSyncSupportError(
			syncSite( 1, {
				name: 'Adventure',
				url: 'https://adventure.wordpress.com',
				syncSupport: 'needs-transfer',
			} )
		);

		expect( error ).toBeInstanceOf( LoggerError );
		expect( error.message ).toBe(
			'Site Adventure requires hosting features to be enabled. Please visit https://my.wordpress.com/sites/adventure.wordpress.com?activate-hosting=true to activate them, then try again.'
		);
	} );

	it( 'tells the user to upgrade the plan for a needs-upgrade site', () => {
		const error = getSyncSupportError(
			syncSite( 2, {
				name: 'Free Site',
				url: 'https://free-site.wordpress.com',
				syncSupport: 'needs-upgrade',
			} )
		);

		expect( error.message ).toBe(
			'Site Free Site requires a plan with hosting features to sync. Please upgrade at https://my.wordpress.com/sites/free-site.wordpress.com?activate-hosting=true, then try again.'
		);
	} );
} );

describe( 'findSyncSiteByIdentifier', () => {
	it( 'throws the hosting-activation error when --remote-site names a needs-transfer site', () => {
		const sites = [
			syncSite( 10, {
				name: 'Adventure',
				url: 'https://adventure.wordpress.com',
				syncSupport: 'needs-transfer',
			} ),
		];

		expect( () => findSyncSiteByIdentifier( sites, '10' ) ).toThrow(
			'Site Adventure requires hosting features to be enabled. Please visit https://my.wordpress.com/sites/adventure.wordpress.com?activate-hosting=true to activate them, then try again.'
		);
		expect( () => findSyncSiteByIdentifier( sites, 'adventure.wordpress.com' ) ).toThrow(
			/activate-hosting=true/
		);
	} );
} );

describe( 'pickSyncSite', () => {
	afterEach( () => {
		vi.mocked( search ).mockReset();
	} );

	it( 'prints the generic message when the account has no sites', async () => {
		await expect( pickSyncSite( [], 'Select a site to push to' ) ).resolves.toBeUndefined();
		expect( console.log ).toHaveBeenCalledWith( 'No syncable sites found.' );
		expect( search ).not.toHaveBeenCalled();
	} );

	it( 'prints the generic message when every site is unsyncable for a reason other than hosting', async () => {
		const sites = [
			syncSite( 1, { syncSupport: 'unsupported' } ),
			syncSite( 2, { syncSupport: 'deleted' } ),
		];

		await expect( pickSyncSite( sites, 'Select a site to push to' ) ).resolves.toBeUndefined();
		expect( console.log ).toHaveBeenCalledWith( 'No syncable sites found.' );
		expect( search ).not.toHaveBeenCalled();
	} );

	it( 'throws the hosting-activation error when the only unsyncable site needs a transfer', async () => {
		const sites = [
			syncSite( 1, {
				name: 'Adventure',
				url: 'https://adventure.wordpress.com',
				syncSupport: 'needs-transfer',
			} ),
		];

		await expect( pickSyncSite( sites, 'Select a site to push to' ) ).rejects.toThrow(
			'Site Adventure requires hosting features to be enabled. Please visit https://my.wordpress.com/sites/adventure.wordpress.com?activate-hosting=true to activate them, then try again.'
		);
		expect( console.log ).not.toHaveBeenCalledWith( 'No syncable sites found.' );
		expect( search ).not.toHaveBeenCalled();
	} );

	it( 'throws the plan-upgrade error when the only unsyncable site needs an upgrade', async () => {
		const sites = [
			syncSite( 1, {
				name: 'Free Site',
				url: 'https://free-site.wordpress.com',
				syncSupport: 'needs-upgrade',
			} ),
		];

		await expect( pickSyncSite( sites, 'Select a site to push to' ) ).rejects.toThrow(
			'Site Free Site requires a plan with hosting features to sync. Please upgrade at https://my.wordpress.com/sites/free-site.wordpress.com?activate-hosting=true, then try again.'
		);
		expect( console.log ).not.toHaveBeenCalledWith( 'No syncable sites found.' );
	} );

	it( 'surfaces activation and upgrade guidance for every needs-transfer and needs-upgrade site', async () => {
		const sites = [
			syncSite( 1, {
				name: 'Adventure',
				url: 'https://adventure.wordpress.com',
				syncSupport: 'needs-transfer',
			} ),
			syncSite( 2, { syncSupport: 'unsupported' } ),
			syncSite( 3, {
				name: 'Free Site',
				url: 'https://free-site.wordpress.com',
				syncSupport: 'needs-upgrade',
			} ),
		];

		await expect( pickSyncSite( sites, 'Select a site to push to' ) ).rejects.toMatchObject( {
			message: [
				'Site Adventure requires hosting features to be enabled. Please visit https://my.wordpress.com/sites/adventure.wordpress.com?activate-hosting=true to activate them, then try again.',
				'Site Free Site requires a plan with hosting features to sync. Please upgrade at https://my.wordpress.com/sites/free-site.wordpress.com?activate-hosting=true, then try again.',
			].join( '\n' ),
		} );
		expect( console.log ).not.toHaveBeenCalledWith( 'No syncable sites found.' );
	} );

	it( 'still opens the picker when at least one site is syncable', async () => {
		const sites = [
			syncSite( 1, { name: 'Ready', url: 'https://ready.example.com' } ),
			syncSite( 2, {
				name: 'Adventure',
				url: 'https://adventure.wordpress.com',
				syncSupport: 'needs-transfer',
			} ),
		];
		vi.mocked( search ).mockResolvedValueOnce( 1 );

		await expect( pickSyncSite( sites, 'Select a site to push to' ) ).resolves.toEqual(
			sites[ 0 ]
		);
		expect( search ).toHaveBeenCalledOnce();
		expect( console.log ).not.toHaveBeenCalledWith( 'No syncable sites found.' );
	} );
} );
