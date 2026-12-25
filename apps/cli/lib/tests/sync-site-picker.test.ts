import { readAuthToken } from '@studio/common/lib/auth-token';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findSyncSiteByIdentifier, getSyncSupportError } from 'cli/lib/sync-site-picker';
import type { SyncSite } from '@studio/common/types/sync';

const activation = vi.hoisted( () => vi.fn() );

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

function site( overrides: Partial< SyncSite > = {} ): SyncSite {
	return {
		id: 42,
		localSiteId: '',
		name: 'Adventure',
		url: 'https://adventure.wpcomstaging.com',
		isStaging: false,
		isPressable: false,
		hostingFeatures: true,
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

	it( 'asks the user to retry when a newly activated Atomic site is still provisioning', async () => {
		activation.mockResolvedValue( {
			step: 'status',
			status: 'pending',
			startedAt: new Date().toISOString(),
		} );

		const error = await getSyncSupportError(
			site( { syncSupport: 'missing-permissions', hostingFeatures: true } )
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
			site( { syncSupport: 'missing-permissions', hostingFeatures: true } )
		);

		expect( error.message ).toBe(
			'Site Adventure is still being set up on WordPress.com. Please try again shortly.'
		);
	} );

	it( 'keeps the administrator message for a real missing-permissions site', async () => {
		const error = await getSyncSupportError(
			site( {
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
			site( { syncSupport: 'missing-permissions', hostingFeatures: true } )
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
			site( { syncSupport: 'missing-permissions', hostingFeatures: true } )
		);

		expect( error.message ).toBe(
			'You do not have permission to sync site Adventure. Please ask a site administrator for access, then try again.'
		);
	} );

	it( 'keeps the administrator message for a Pressable site without manage rights', async () => {
		const error = await getSyncSupportError(
			site( {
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

	it( 'still reports a site that needs hosting features activated', async () => {
		const error = await getSyncSupportError(
			site( {
				syncSupport: 'needs-transfer',
				hostingFeatures: false,
				url: 'https://adventure.wordpress.com',
			} )
		);

		expect( error.message ).toContain( 'requires hosting features to be enabled' );
		expect( error.message ).toContain(
			'https://my.wordpress.com/sites/adventure.wordpress.com?activate-hosting=true'
		);
		expect( activation ).not.toHaveBeenCalled();
	} );
} );

describe( 'findSyncSiteByIdentifier', () => {
	beforeEach( () => {
		signedIn();
	} );

	it( 'returns a syncable site matched by ID or hostname', async () => {
		const remote = site();

		await expect( findSyncSiteByIdentifier( [ remote ], '42' ) ).resolves.toEqual( remote );
		await expect(
			findSyncSiteByIdentifier( [ remote ], 'adventure.wpcomstaging.com' )
		).resolves.toEqual( remote );
	} );

	it( 'throws the setup message when push targets a site that is still transferring', async () => {
		activation.mockResolvedValue( {
			step: 'status',
			status: 'pending',
			startedAt: new Date().toISOString(),
		} );
		const remote = site( { syncSupport: 'missing-permissions', hostingFeatures: true } );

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
		const remote = site( {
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
