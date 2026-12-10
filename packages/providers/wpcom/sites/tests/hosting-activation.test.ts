import { expect, it, vi } from 'vitest';
import { wpcomClient } from '../../api';
import {
	fetchHostingEligibility,
	fetchLatestHostingTransfer,
	initiateHostingTransfer,
} from '../api';

vi.mock( '../../api' );

it( 'parses WordPress.com hosting eligibility and transfer responses', async () => {
	const siteId = 259639437;
	const domainNames = { current: 'example.wordpress.com', new: 'example.wpcomstaging.com' };
	const transfer = {
		atomic_transfer_id: 2160691,
		blog_id: siteId,
		status: 'active',
		created_at: '2026-12-10 12:00:00',
		is_stuck: false,
	};
	const get = vi
		.fn()
		.mockResolvedValueOnce( {
			is_eligible: true,
			errors: [],
			warnings: {
				plugins: [],
				widgets: [],
				legacy: [],
				subdomain: [
					{
						id: 'wordpress_subdomain',
						name: 'WordPress.com Subdomains',
						description: '<strong>Your default site address will change.</strong>',
						support_url: 'https://wordpress.com/support/',
						domain_names: domainNames,
					},
				],
			},
		} )
		.mockRejectedValueOnce( { status: 404, error: 'no_transfer_record' } )
		.mockResolvedValueOnce( { ...transfer, status: 'completed' } );
	const post = vi.fn().mockResolvedValueOnce( { ...transfer, success: true } );
	vi.mocked( wpcomClient ).mockReturnValue( { req: { get, post } } as unknown as ReturnType<
		typeof wpcomClient
	> );

	const eligibility = await fetchHostingEligibility( 'token', siteId );
	expect( eligibility.is_eligible ).toBe( true );
	expect( eligibility.errors ).toEqual( [] );
	expect( eligibility.warnings.subdomain[ 0 ].domain_names ).toEqual( domainNames );
	expect( get ).toHaveBeenNthCalledWith( 1, {
		path: `/sites/${ siteId }/automated-transfers/eligibility`,
		apiVersion: '1.1',
	} );
	await expect( fetchLatestHostingTransfer( 'token', siteId ) ).resolves.toBeNull();
	await expect( initiateHostingTransfer( 'token', siteId ) ).resolves.toEqual( {
		...transfer,
		success: true,
	} );
	expect( post ).toHaveBeenCalledExactlyOnceWith( {
		path: `/sites/${ siteId }/automated-transfers/initiate`,
		apiVersion: '1.1',
		body: { context: 'hosting' },
	} );
	await expect( fetchLatestHostingTransfer( 'token', siteId ) ).resolves.toEqual( {
		...transfer,
		status: 'completed',
	} );
	expect( get ).toHaveBeenLastCalledWith( {
		path: `/sites/${ siteId }/atomic/transfers/latest`,
		apiNamespace: 'wpcom/v2',
	} );
} );
