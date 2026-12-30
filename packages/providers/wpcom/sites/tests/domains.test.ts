import { beforeEach, describe, expect, it, vi } from 'vitest';
import { wpcomClient } from '../../api';
import { wpcomSites } from '../index';

vi.mock( '../../api' );

const config = { token: 'token' };
const site = { id: 42, url: 'https://farm.example.com' };
const domains = wpcomSites.domains!;

const get = vi.fn();
const post = vi.fn();

const availability: Record< string, object > = {
	'free.com': {
		domain_name: 'free.com',
		status: 'available',
		mappable: 'mappable',
		product_id: 6,
		product_slug: 'domain_reg',
		supports_privacy: true,
		cost: '€13',
		renew_cost: '€13',
	},
	'taken.com': {
		domain_name: 'taken.com',
		status: 'transferrable',
		mappable: 'mappable',
		product_slug: 'domain_transfer',
		cost: '€13',
	},
	'google.com': { domain_name: 'google.com', status: 'blacklisted_domain' },
	'sale.blog': {
		domain_name: 'sale.blog',
		status: 'available',
		cost: '€21',
		renew_cost: '€21',
		sale_cost: 2.1,
		currency_code: 'EUR',
	},
};

let cart: object;

const dnsRecords = [
	{ id: 'wpcom:A:farm.com.:farm.com', name: 'farm.com.', type: 'A', protected_field: true },
	{ id: 'user_record:www', name: 'www', type: 'CNAME', data: 'farm.com.', ttl: 3600 },
	{ id: 'user_record:txt', name: 'farm.com.', type: 'TXT', data: 'v=spf1 ~all', ttl: 3600 },
];

beforeEach( () => {
	vi.resetAllMocks();
	cart = { products: [], coupon: '', next_domain_is_free: false };
	vi.mocked( wpcomClient ).mockReturnValue( { req: { get, post } } as never );
	get.mockImplementation( ( { path }: { path: string }, query?: { auth_code?: string } ) => {
		const domain = path.match( /^\/domains\/([^/]+)\// )?.[ 1 ];
		if ( path.endsWith( '/is-available' ) ) {
			return Promise.resolve( availability[ domain! ] );
		}
		if ( path.endsWith( '/inbound-transfer-check-auth-code' ) ) {
			return Promise.resolve( { success: query?.auth_code === 'right' } );
		}
		if ( path.startsWith( '/me/shopping-cart/' ) ) {
			return Promise.resolve( cart );
		}
		if ( path.endsWith( '/dns' ) ) {
			return Promise.resolve( { records: dnsRecords } );
		}
		return Promise.reject( new Error( `Unexpected ${ path }` ) );
	} );
} );

describe( 'check', () => {
	it( 'says how each domain can be had', async () => {
		await expect( domains.check( config, 'free.com' ) ).resolves.toEqual( {
			domain: 'free.com',
			kinds: [ 'register' ],
			price: '€13',
			renewalPrice: '€13',
		} );
		await expect( domains.check( config, 'taken.com' ) ).resolves.toMatchObject( {
			kinds: [ 'transfer', 'connect' ],
		} );
		await expect( domains.check( config, 'google.com' ) ).resolves.toEqual( {
			domain: 'google.com',
			kinds: [],
			reason: 'blacklisted_domain',
		} );
	} );

	it( 'gives the first year’s sale price', async () => {
		await expect( domains.check( config, 'sale.blog' ) ).resolves.toMatchObject( {
			price: new Intl.NumberFormat( undefined, { style: 'currency', currency: 'EUR' } ).format(
				2.1
			),
			renewalPrice: '€21',
		} );
	} );

	it( 'marks a registration the site’s plan pays for', async () => {
		cart = { ...cart, next_domain_is_free: true };
		await expect( domains.check( config, 'free.com', site ) ).resolves.toMatchObject( {
			free: true,
		} );
	} );

	it( 'still marks it free once the cart has given it the plan’s domain', async () => {
		cart = { ...cart, products: [ { product_slug: 'domain_reg', meta: 'free.com', cost: 0 } ] };
		await expect( domains.check( config, 'free.com', site ) ).resolves.toMatchObject( {
			free: true,
		} );
	} );
} );

describe( 'addToCart', () => {
	it( 'adds the domain next to what the cart holds and returns the site’s checkout', async () => {
		const plan = { product_id: 1008, product_slug: 'business-bundle', volume: 1 };
		cart = { ...cart, products: [ plan ] };

		await expect(
			domains.addToCart( config, site, { domain: 'free.com', kind: 'register' } )
		).resolves.toEqual( { checkoutUrl: 'https://wordpress.com/checkout/farm.example.com' } );

		expect( post ).toHaveBeenCalledWith(
			expect.objectContaining( {
				path: '/me/shopping-cart/42',
				body: expect.objectContaining( {
					products: [
						plan,
						expect.objectContaining( { product_slug: 'domain_reg', meta: 'free.com' } ),
					],
				} ),
			} )
		);
	} );

	it( 'leaves the cart alone when the domain is already in it', async () => {
		cart = { ...cart, products: [ { product_slug: 'domain_map', meta: 'taken.com' } ] };
		await domains.addToCart( config, site, { domain: 'taken.com', kind: 'connect' } );
		expect( post ).not.toHaveBeenCalled();
	} );

	it( 'checks a transfer’s authorization code before adding it', async () => {
		await expect(
			domains.addToCart( config, site, {
				domain: 'taken.com',
				kind: 'transfer',
				authCode: 'wrong',
			} )
		).rejects.toThrow( 'not valid' );
		expect( post ).not.toHaveBeenCalled();

		await domains.addToCart( config, site, {
			domain: 'taken.com',
			kind: 'transfer',
			authCode: 'right',
		} );
		expect( post ).toHaveBeenCalledWith(
			expect.objectContaining( {
				body: expect.objectContaining( {
					products: [
						expect.objectContaining( {
							product_slug: 'domain_transfer',
							extra: expect.objectContaining( { auth_code: 'right' } ),
						} ),
					],
				} ),
			} )
		);
	} );

	it( 'buys a domain on its own without a site, saying who sold it', async () => {
		await expect(
			domains.addToCart( config, undefined, {
				domain: 'free.com',
				kind: 'register',
				source: 'studio-code',
				aiSessionId: 'session-1',
			} )
		).resolves.toEqual( {
			checkoutUrl: 'https://wordpress.com/checkout/no-site?isDomainOnly=1&signup=0',
		} );
		expect( post ).toHaveBeenCalledWith(
			expect.objectContaining( {
				path: '/me/shopping-cart/no-site',
				body: expect.objectContaining( {
					blog_id: 0,
					cart_key: 'no-site',
					products: [
						expect.objectContaining( {
							extra: expect.objectContaining( {
								isDomainOnlySitelessCheckout: true,
								source: 'studio-code',
								ai_session_id: 'session-1',
							} ),
						} ),
					],
				} ),
			} )
		);
		await expect(
			domains.addToCart( config, undefined, { domain: 'taken.com', kind: 'connect' } )
		).rejects.toThrow( 'hosted by WordPress.com' );
	} );

	it( 'refuses a kind the domain doesn’t allow', async () => {
		await expect(
			domains.addToCart( config, site, { domain: 'taken.com', kind: 'register' } )
		).rejects.toThrow( 'can’t be registered' );
	} );
} );

describe( 'updateDns', () => {
	const sent = () => JSON.parse( post.mock.calls[ 0 ][ 0 ].body.dns );

	it( 'replaces the records of a type and name with the ones a host asks for', async () => {
		post.mockResolvedValue( { success: true, records: dnsRecords } );

		await expect(
			domains.updateDns( config, 'farm.com', {
				remove: [ { type: 'A', name: '@' } ],
				add: [
					{ type: 'a', name: '@', value: '192.0.2.1' },
					{ type: 'CNAME', name: 'www.farm.com', value: 'host.example.net' },
				],
			} )
		).resolves.toContainEqual( {
			type: 'A',
			name: '@',
			managed: true,
		} );

		expect( sent() ).toEqual( {
			records_to_add: [
				{ type: 'A', name: 'farm.com.', data: '192.0.2.1' },
				{ type: 'CNAME', name: 'www', data: 'host.example.net.' },
			],
			records_to_remove: [ dnsRecords[ 0 ] ],
		} );
	} );

	it( 'removes only the record with the given value', async () => {
		post.mockResolvedValue( { success: true, records: [] } );
		await domains.updateDns( config, 'farm.com', {
			remove: [ { type: 'CNAME', name: 'www', value: 'farm.com' } ],
		} );
		expect( sent().records_to_remove ).toEqual( [ dnsRecords[ 1 ] ] );

		await expect(
			domains.updateDns( config, 'farm.com', {
				remove: [ { type: 'TXT', name: '@', value: 'other' } ],
			} )
		).rejects.toThrow( 'farm.com has no TXT record named @.' );
	} );
} );

describe( 'setNameservers', () => {
	it( 'sends each nameserver', async () => {
		post.mockResolvedValue( { success: true } );
		await domains.setNameservers( config, 'farm.com', [ 'ns1.host.example.', 'ns2.host.example' ] );
		expect( post ).toHaveBeenCalledWith(
			expect.objectContaining( {
				path: '/domains/farm.com/nameservers',
				body: {
					nameservers: [ { nameserver: 'ns1.host.example' }, { nameserver: 'ns2.host.example' } ],
				},
			} )
		);
	} );
} );
