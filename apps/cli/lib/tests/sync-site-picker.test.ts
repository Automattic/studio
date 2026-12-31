// @vitest-environment node
import { readAuthToken } from '@studio/common/lib/auth-token';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { search } from 'cli/lib/prompts';
import {
	findSyncSiteByIdentifier,
	getSyncSupportError,
	pickSyncSite,
} from 'cli/lib/sync-site-picker';
import { LoggerError } from 'cli/logger';
import type { SyncSite } from '@studio/common/types/sync';

const activation = vi.hoisted( () => vi.fn() );

vi.mock( 'cli/lib/prompts', () => ( { search: vi.fn(), select: vi.fn() } ) );

vi.mock( '@studio/common/lib/auth-token', () => ( {
	readAuthToken: vi.fn(),
} ) );

vi.mock( '@studio/providers/services', async ( importActual ) => {
	const actual = await importActual< typeof import('@studio/providers/services') >();
	return {
		...actual,
		getProviderServices: ( id: Parameters< typeof actual.getProviderServices >[ 0 ] ) => {
			const services = actual.getProviderServices( id );
			if ( id !== 'wpcom' || ! services.sites ) {
				return services;
			}
			return {
				...services,
				sites: {
					...services.sites,
					activation,
				},
			};
		},
	};
} );

function syncSite( id: number, overrides: Partial< SyncSite > = {} ): SyncSite {
	return {
		id,
		localSiteId: '',
		name: `Site ${ id }`,
		url: `https://site-${ id }.example.com`,
		isStaging: false,
		isPressable: false,
		hostingFeatures: false,
		syncSupport: 'syncable',
		lastPullTimestamp: null,
		lastPushTimestamp: null,
		...overrides,
	};
}

function signedIn() {
	vi.mocked( readAuthToken ).mockResolvedValue( {
		accessToken: 'token',
		id: 1,
		email: 'owner@example.com',
		displayName: 'Owner',
		expirationTime: Date.now() + 60_000,
		expiresIn: 60,
	} );
}

describe( 'getSyncSupportError', () => {
	beforeEach( () => {
		signedIn();
		activation.mockResolvedValue( { step: 'status', status: 'none' } );
	} );

	it( 'tells the user to activate hosting features for a needs-transfer site', async () => {
		const error = await getSyncSupportError(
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
		expect( activation ).not.toHaveBeenCalled();
	} );

	it( 'tells the user to upgrade the plan for a needs-upgrade site', async () => {
		const error = await getSyncSupportError(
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

	it( 'asks the user to retry when a newly activated Atomic site is still provisioning', async () => {
		activation.mockResolvedValue( {
			step: 'status',
			status: 'pending',
			startedAt: new Date().toISOString(),
		} );

		const error = await getSyncSupportError(
			syncSite( 42, {
				name: 'Adventure',
				url: 'https://adventure.wpcomstaging.com',
				syncSupport: 'missing-permissions',
				hostingFeatures: true,
			} )
		);

		expect( error.message ).toBe(
			'Site Adventure is still being set up on WordPress.com. Please try again shortly.'
		);
		expect( error.message ).not.toContain( 'administrator' );
		expect( activation ).toHaveBeenCalledExactlyOnceWith( { token: 'token' }, 42, 'status' );
	} );

	it( 'asks the user to retry while WordPress.com is still finishing a recent transfer', async () => {
		activation.mockResolvedValue( {
			step: 'status',
			status: 'completed',
			startedAt: new Date( Date.now() - 60_000 ).toISOString(),
		} );

		const error = await getSyncSupportError(
			syncSite( 42, {
				name: 'Adventure',
				url: 'https://adventure.wpcomstaging.com',
				syncSupport: 'missing-permissions',
				hostingFeatures: true,
			} )
		);

		expect( error.message ).toBe(
			'Site Adventure is still being set up on WordPress.com. Please try again shortly.'
		);
	} );

	it( 'keeps the administrator message for a real missing-permissions site', async () => {
		const error = await getSyncSupportError(
			syncSite( 42, {
				name: 'Adventure',
				syncSupport: 'missing-permissions',
				hostingFeatures: false,
				url: 'https://adventure.wordpress.com',
			} )
		);

		expect( error.message ).toBe(
			'You do not have permission to sync site Adventure. Please ask a site administrator for access, then try again.'
		);
		expect( activation ).not.toHaveBeenCalled();
	} );

	it( 'keeps the administrator message when an Atomic site has no recent transfer', async () => {
		activation.mockResolvedValue( { step: 'status', status: 'none' } );

		const error = await getSyncSupportError(
			syncSite( 42, {
				name: 'Adventure',
				syncSupport: 'missing-permissions',
				hostingFeatures: true,
			} )
		);

		expect( error.message ).toBe(
			'You do not have permission to sync site Adventure. Please ask a site administrator for access, then try again.'
		);
	} );

	it( 'keeps the administrator message when a completed transfer is outside the setup window', async () => {
		activation.mockResolvedValue( {
			step: 'status',
			status: 'completed',
			startedAt: new Date( Date.now() - 31 * 60_000 ).toISOString(),
		} );

		const error = await getSyncSupportError(
			syncSite( 42, {
				name: 'Adventure',
				syncSupport: 'missing-permissions',
				hostingFeatures: true,
			} )
		);

		expect( error.message ).toBe(
			'You do not have permission to sync site Adventure. Please ask a site administrator for access, then try again.'
		);
	} );

	it( 'keeps the administrator message for a Pressable site without manage rights', async () => {
		const error = await getSyncSupportError(
			syncSite( 42, {
				name: 'Adventure',
				syncSupport: 'missing-permissions',
				hostingFeatures: false,
				isPressable: true,
			} )
		);

		expect( error.message ).toBe(
			'You do not have permission to sync site Adventure. Please ask a site administrator for access, then try again.'
		);
		expect( activation ).not.toHaveBeenCalled();
	} );
} );

describe( 'findSyncSiteByIdentifier', () => {
	beforeEach( () => {
		signedIn();
		activation.mockResolvedValue( { step: 'status', status: 'none' } );
	} );

	it( 'returns a syncable site matched by ID or hostname', async () => {
		const remote = syncSite( 42, {
			name: 'Adventure',
			url: 'https://adventure.wpcomstaging.com',
			hostingFeatures: true,
		} );

		await expect( findSyncSiteByIdentifier( [ remote ], '42' ) ).resolves.toEqual( remote );
		await expect(
			findSyncSiteByIdentifier( [ remote ], 'adventure.wpcomstaging.com' )
		).resolves.toEqual( remote );
	} );

	it( 'throws the hosting-activation error when --remote-site names a needs-transfer site', async () => {
		const sites = [
			syncSite( 10, {
				name: 'Adventure',
				url: 'https://adventure.wordpress.com',
				syncSupport: 'needs-transfer',
			} ),
		];

		await expect( findSyncSiteByIdentifier( sites, '10' ) ).rejects.toThrow(
			'Site Adventure requires hosting features to be enabled. Please visit https://my.wordpress.com/sites/adventure.wordpress.com?activate-hosting=true to activate them, then try again.'
		);
		await expect( findSyncSiteByIdentifier( sites, 'adventure.wordpress.com' ) ).rejects.toThrow(
			/activate-hosting=true/
		);
	} );

	it( 'throws the setup message when push targets a site that is still transferring', async () => {
		activation.mockResolvedValue( {
			step: 'status',
			status: 'pending',
			startedAt: new Date().toISOString(),
		} );
		const remote = syncSite( 42, {
			name: 'Adventure',
			url: 'https://adventure.wpcomstaging.com',
			syncSupport: 'missing-permissions',
			hostingFeatures: true,
		} );

		await expect( findSyncSiteByIdentifier( [ remote ], '42' ) ).rejects.toThrow(
			'Site Adventure is still being set up on WordPress.com. Please try again shortly.'
		);
		await expect(
			findSyncSiteByIdentifier( [ remote ], 'adventure.wpcomstaging.com' )
		).rejects.toThrow(
			'Site Adventure is still being set up on WordPress.com. Please try again shortly.'
		);
	} );

	it( 'throws the administrator message when the matched site truly lacks permissions', async () => {
		const remote = syncSite( 42, {
			name: 'Adventure',
			syncSupport: 'missing-permissions',
			hostingFeatures: false,
			url: 'https://adventure.wordpress.com',
		} );

		await expect( findSyncSiteByIdentifier( [ remote ], '42' ) ).rejects.toThrow(
			'You do not have permission to sync site Adventure. Please ask a site administrator for access, then try again.'
		);
		expect( activation ).not.toHaveBeenCalled();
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
