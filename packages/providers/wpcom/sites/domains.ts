import { __, sprintf } from '@wordpress/i18n';
import { z } from 'zod';
import { RemoteSiteError } from '../../errors';
import { wpcomClient } from '../api';
import type {
	DnsChanges,
	DnsRecord,
	DomainAvailability,
	DomainCartOrder,
	DomainKind,
	DomainNameservers,
	DomainSite,
	RemoteSite,
	SiteDomain,
} from '../../types';

const siteSchema = z.object( {
	ID: z.number(),
	name: z.string().catch( '' ),
	URL: z.string(),
	jetpack: z.boolean().catch( false ),
	is_wpcom_atomic: z.boolean().catch( false ),
} );

const availabilitySchema = z.object( {
	domain_name: z.string(),
	status: z.string(),
	mappable: z.string().optional(),
	transferrability: z.string().optional(),
	product_slug: z.string().optional(),
	product_id: z.number().optional(),
	supports_privacy: z.boolean().optional(),
	is_premium: z.boolean().optional(),
	cost: z.string().optional(),
	renew_cost: z.string().optional(),
	sale_cost: z.number().optional(),
	currency_code: z.string().optional(),
} );
type Availability = z.infer< typeof availabilitySchema >;

const suggestionsSchema = z.array(
	z.object( {
		domain_name: z.string(),
		product_slug: z.string().optional(),
		is_premium: z.boolean().optional(),
		cost: z.string().optional(),
		renew_cost: z.string().optional(),
		sale_cost: z.number().optional(),
		currency_code: z.string().optional(),
	} )
);

const cartProductSchema = z
	.object( {
		product_id: z.number().optional(),
		product_slug: z.string(),
		meta: z.string().optional(),
		volume: z.number().optional(),
		quantity: z.number().nullish(),
		extra: z.record( z.string(), z.unknown() ).optional(),
		cost: z.number().optional(),
	} )
	.loose();

const cartSchema = z
	.object( {
		products: z.array( cartProductSchema ).catch( [] ),
		coupon: z.string().catch( '' ),
		next_domain_is_free: z.boolean().catch( false ),
		tax: z.object( { location: z.record( z.string(), z.unknown() ).catch( {} ) } ).optional(),
	} )
	.loose();
type CartProduct = z.infer< typeof cartProductSchema >;
type Cart = z.infer< typeof cartSchema >;

const siteDomainsSchema = z.object( {
	domains: z.array(
		z.object( {
			domain: z.string(),
			type: z.string(),
			wpcom_domain: z.boolean().catch( false ),
			has_registration: z.boolean().catch( false ),
			primary_domain: z.boolean().catch( false ),
			expiry: z.union( [ z.string(), z.literal( false ) ] ).nullish(),
			auto_renewing: z.union( [ z.boolean(), z.number() ] ).nullish(),
			points_to_wpcom: z.boolean().nullish(),
			ssl_status: z.string().nullish(),
		} )
	),
} );

const accountDomainsSchema = z.object( {
	domains: z.array(
		z.object( {
			domain: z.string(),
			type: z.string(),
			blog_id: z.number(),
			site_slug: z.string(),
			wpcom_domain: z.boolean().catch( false ),
			has_registration: z.boolean().catch( false ),
			expiry: z.union( [ z.string(), z.literal( false ) ] ).nullish(),
			auto_renewing: z.union( [ z.boolean(), z.number() ] ).nullish(),
			domain_status: z.object( { status: z.string() } ).nullish(),
		} )
	),
} );

const dnsRecordSchema = z
	.object( {
		type: z.string(),
		name: z.string(),
		data: z.string().optional(),
		ttl: z.number().optional(),
		aux: z.number().optional(),
		protected_field: z.boolean().optional(),
	} )
	.loose();
type RawDnsRecord = z.infer< typeof dnsRecordSchema >;

const dnsSchema = z.object( { records: z.array( dnsRecordSchema ) } );

const nameserversSchema = z.object( {
	nameservers: z.array( z.string() ),
	is_using_default_nameservers: z.boolean().catch( false ),
	default_nameservers: z.array( z.string() ).catch( [] ),
} );

// Record types whose value is a hostname, which WordPress.com stores with a trailing dot.
const HOSTNAME_TYPES = [ 'ALIAS', 'CNAME', 'MX', 'NS' ];

// No site's cart: a domain bought on its own.
const NO_SITE = 'no-site';

// WordPress.com takes a site by its ID or its address, with `::` for the slashes of a site in a
// folder, which is also how its pages name the site.
function siteSlug( identifier: string ): string {
	return identifier
		.trim()
		.replace( /^https?:\/\//, '' )
		.replace( /\/+$/, '' )
		.replace( /\//g, '::' );
}

// The CLI shows the cause's message after this one: WordPress.com's own words for what went wrong.
async function request< T >( message: string, run: () => Promise< T > ): Promise< T > {
	try {
		return await run();
	} catch ( error ) {
		if ( error instanceof RemoteSiteError ) {
			throw error;
		}
		throw new RemoteSiteError( message, 'domains', { cause: error } );
	}
}

export async function findSite( token: string, identifier: string ): Promise< DomainSite > {
	const response = await request(
		sprintf( __( 'No WordPress.com site found matching "%s"' ), identifier ),
		() =>
			wpcomClient( token ).req.get(
				{ path: `/sites/${ encodeURIComponent( siteSlug( identifier ) ) }`, apiVersion: '1.1' },
				{ fields: 'ID,URL,name,jetpack,is_wpcom_atomic' }
			)
	);
	const site = siteSchema.parse( response );
	return {
		id: site.ID,
		name: site.name,
		url: site.URL,
		hostedElsewhere: site.jetpack && ! site.is_wpcom_atomic,
	};
}

async function getCart( token: string, cartKey: RemoteSite[ 'id' ] ) {
	const response = await request( __( 'Failed to read the cart' ), () =>
		wpcomClient( token ).req.get( {
			path: `/me/shopping-cart/${ cartKey }`,
			apiNamespace: 'rest/v1.1',
		} )
	);
	return cartSchema.parse( response );
}

// The plan pays the first year of one registration: the next domain added to the cart, or the one
// the cart already gives it to.
function isFreeWithPlan( cart: Cart | undefined, domain: string, premium?: boolean ): boolean {
	if ( ! cart || premium ) {
		return false;
	}
	return (
		cart.next_domain_is_free ||
		cart.products.some(
			( product ) => product.cost === 0 && product.meta?.toLowerCase() === domain.toLowerCase()
		)
	);
}

// WordPress.com formats regular prices, and gives a first-year sale price as a number.
function firstYearPrice( price: {
	cost?: string;
	sale_cost?: number;
	currency_code?: string;
} ): string | undefined {
	if ( price.sale_cost === undefined || ! price.currency_code ) {
		return price.cost;
	}
	return new Intl.NumberFormat( undefined, {
		style: 'currency',
		currency: price.currency_code,
	} ).format( price.sale_cost );
}

function kindsOf( availability: Availability ): DomainKind[] {
	const kinds: DomainKind[] = [];
	if ( availability.status.startsWith( 'available' ) ) {
		kinds.push( 'register' );
	} else if ( ( availability.transferrability ?? availability.status ) === 'transferrable' ) {
		kinds.push( 'transfer' );
	}
	if ( ! kinds.includes( 'register' ) && availability.mappable === 'mappable' ) {
		kinds.push( 'connect' );
	}
	return kinds;
}

async function getAvailability( token: string, domain: string ): Promise< Availability > {
	const response = await request( sprintf( __( 'Failed to check %s' ), domain ), () =>
		wpcomClient( token ).req.get( {
			path: `/domains/${ encodeURIComponent( domain ) }/is-available`,
			apiNamespace: 'rest/v1.3',
		} )
	);
	return availabilitySchema.parse( response );
}

export async function checkDomain(
	token: string,
	domain: string,
	site?: Pick< RemoteSite, 'id' >
): Promise< DomainAvailability > {
	const [ availability, cart ] = await Promise.all( [
		getAvailability( token, domain ),
		site ? getCart( token, site.id ) : undefined,
	] );
	const kinds = kindsOf( availability );
	const priced = kinds[ 0 ] === 'register' || kinds[ 0 ] === 'transfer';
	return {
		domain: availability.domain_name,
		kinds,
		...( priced && firstYearPrice( availability ) && { price: firstYearPrice( availability ) } ),
		...( priced && availability.renew_cost && { renewalPrice: availability.renew_cost } ),
		...( kinds[ 0 ] === 'register' &&
			isFreeWithPlan( cart, availability.domain_name, availability.is_premium ) && { free: true } ),
		...( ! kinds.length && { reason: availability.status } ),
	};
}

export async function searchDomains(
	token: string,
	query: string,
	options: { count?: number; tlds?: string[]; site?: Pick< RemoteSite, 'id' > } = {}
): Promise< DomainAvailability[] > {
	const [ response, cart ] = await Promise.all( [
		request( __( 'Failed to search for domains' ), () =>
			wpcomClient( token ).req.get(
				{ path: '/domains/suggestions', apiNamespace: 'rest/v1.1' },
				{
					query,
					quantity: options.count ?? 10,
					...( options.tlds?.length && { tlds: options.tlds } ),
				}
			)
		),
		options.site ? getCart( token, options.site.id ) : undefined,
	] );
	return suggestionsSchema.parse( response ).map( ( suggestion ) => ( {
		domain: suggestion.domain_name,
		kinds: [ 'register' ],
		...( firstYearPrice( suggestion ) && { price: firstYearPrice( suggestion ) } ),
		...( suggestion.renew_cost && { renewalPrice: suggestion.renew_cost } ),
		...( isFreeWithPlan( cart, suggestion.domain_name, suggestion.is_premium ) && { free: true } ),
	} ) );
}

function kindOfDomain( domain: {
	type: string;
	wpcom_domain: boolean;
	has_registration: boolean;
} ): SiteDomain[ 'kind' ] {
	if ( domain.wpcom_domain ) {
		return 'address';
	}
	if ( domain.type === 'transfer' ) {
		return 'transfer';
	}
	return domain.has_registration ? 'registration' : 'connection';
}

export async function listDomains(
	token: string,
	site?: Pick< RemoteSite, 'id' >
): Promise< SiteDomain[] > {
	if ( ! site ) {
		const response = await request( __( 'Failed to load your domains' ), () =>
			wpcomClient( token ).req.get(
				{ path: '/all-domains', apiNamespace: 'rest/v1.1' },
				{ no_wpcom: true, resolve_status: true }
			)
		);
		return accountDomainsSchema.parse( response ).domains.map( ( domain ) => ( {
			domain: domain.domain,
			site: { id: domain.blog_id, url: `https://${ domain.site_slug.replace( /::/g, '/' ) }` },
			kind: kindOfDomain( domain ),
			...( domain.expiry && { expires: domain.expiry } ),
			...( domain.auto_renewing != null && { autoRenew: Boolean( domain.auto_renewing ) } ),
			...( domain.domain_status && { status: domain.domain_status.status } ),
		} ) );
	}

	const response = await request( __( 'Failed to load the site’s domains' ), () =>
		wpcomClient( token ).req.get( {
			path: `/sites/${ site.id }/domains`,
			apiNamespace: 'rest/v1.2',
		} )
	);
	return siteDomainsSchema.parse( response ).domains.map( ( domain ) => ( {
		domain: domain.domain,
		kind: kindOfDomain( domain ),
		primary: domain.primary_domain,
		...( domain.expiry && { expires: domain.expiry } ),
		...( domain.auto_renewing != null && { autoRenew: Boolean( domain.auto_renewing ) } ),
		...( domain.points_to_wpcom != null && { pointsToSite: domain.points_to_wpcom } ),
		...( domain.ssl_status && { ssl: domain.ssl_status } ),
	} ) );
}

// `@` for the domain itself, otherwise relative to it.
function relativeName( domain: string, name: string ): string {
	const zone = domain.toLowerCase();
	const host = name.toLowerCase().replace( /\.$/, '' );
	if ( host === '' || host === '@' || host === zone ) {
		return '@';
	}
	return host.endsWith( `.${ zone }` ) ? host.slice( 0, -zone.length - 1 ) : host;
}

function toDnsRecord( domain: string, record: RawDnsRecord ): DnsRecord {
	return {
		type: record.type,
		name: relativeName( domain, record.name ),
		...( record.data !== undefined && { value: record.data } ),
		...( record.ttl !== undefined && { ttl: record.ttl } ),
		...( record.aux !== undefined && { priority: record.aux } ),
		managed: Boolean( record.protected_field ),
	};
}

async function getRawDnsRecords( token: string, domain: string ): Promise< RawDnsRecord[] > {
	const response = await request(
		sprintf( __( 'Failed to load the DNS records of %s' ), domain ),
		() =>
			wpcomClient( token ).req.get( {
				path: `/domains/${ encodeURIComponent( domain ) }/dns`,
				apiNamespace: 'rest/v1.1',
			} )
	);
	return dnsSchema.parse( response ).records;
}

export async function getDnsRecords( token: string, domain: string ): Promise< DnsRecord[] > {
	return ( await getRawDnsRecords( token, domain ) ).map( ( record ) =>
		toDnsRecord( domain, record )
	);
}

function sameValue( type: string, a: string | undefined, b: string ): boolean {
	const normalize = ( value: string ) =>
		HOSTNAME_TYPES.includes( type ) ? value.replace( /\.$/, '' ).toLowerCase() : value;
	return a !== undefined && normalize( a ) === normalize( b );
}

export async function updateDnsRecords(
	token: string,
	domain: string,
	changes: DnsChanges
): Promise< DnsRecord[] > {
	const toAdd = ( changes.add ?? [] ).map( ( record ) => {
		const type = record.type.toUpperCase();
		const name = relativeName( domain, record.name );
		return {
			type,
			name: name === '@' ? `${ domain.toLowerCase() }.` : name,
			data: HOSTNAME_TYPES.includes( type )
				? `${ record.value.replace( /\.$/, '' ) }.`
				: record.value,
			...( record.ttl !== undefined && { ttl: record.ttl } ),
			...( record.priority !== undefined && { aux: record.priority } ),
		};
	} );

	let toRemove: RawDnsRecord[] = [];
	if ( changes.remove?.length ) {
		const existing = await getRawDnsRecords( token, domain );
		toRemove = changes.remove.flatMap( ( wanted ) => {
			const type = wanted.type.toUpperCase();
			const name = relativeName( domain, wanted.name );
			const matches = existing.filter( ( record ) => {
				const current = toDnsRecord( domain, record );
				return (
					current.type === type &&
					current.name === name &&
					( wanted.value === undefined || sameValue( type, current.value, wanted.value ) )
				);
			} );
			if ( ! matches.length ) {
				throw new RemoteSiteError(
					sprintf(
						/* translators: 1: a DNS record type, such as A. 2: its name, such as www. 3: a domain. */
						__( '%3$s has no %1$s record named %2$s.' ),
						type,
						name,
						domain
					),
					'domains'
				);
			}
			return matches;
		} );
	}

	const response = await request(
		sprintf( __( 'Failed to update the DNS records of %s' ), domain ),
		() =>
			wpcomClient( token ).req.post( {
				path: `/domains/${ encodeURIComponent( domain ) }/dns`,
				apiNamespace: 'rest/v1.1',
				body: { dns: JSON.stringify( { records_to_add: toAdd, records_to_remove: toRemove } ) },
			} )
	);
	return dnsSchema.parse( response ).records.map( ( record ) => toDnsRecord( domain, record ) );
}

export async function getNameservers(
	token: string,
	domain: string
): Promise< DomainNameservers > {
	const response = await request(
		sprintf( __( 'Failed to load the nameservers of %s' ), domain ),
		() =>
			wpcomClient( token ).req.get( {
				path: `/domains/${ encodeURIComponent( domain ) }/nameservers`,
				apiNamespace: 'rest/v1.2',
			} )
	);
	const { nameservers, is_using_default_nameservers, default_nameservers } =
		nameserversSchema.parse( response );
	return {
		current: nameservers.map( ( nameserver ) => nameserver.toLowerCase() ),
		provider: default_nameservers.map( ( nameserver ) => nameserver.toLowerCase() ),
		usesProvider: is_using_default_nameservers,
	};
}

export async function setNameservers(
	token: string,
	domain: string,
	nameservers: string[]
): Promise< void > {
	await request( sprintf( __( 'Failed to change the nameservers of %s' ), domain ), () =>
		wpcomClient( token ).req.post( {
			path: `/domains/${ encodeURIComponent( domain ) }/nameservers`,
			apiNamespace: 'rest/v1.1',
			body: {
				nameservers: nameservers.map( ( nameserver ) => ( {
					nameserver: nameserver.trim().replace( /\.$/, '' ),
				} ) ),
			},
		} )
	);
}

export async function setPrimaryDomain(
	token: string,
	site: Pick< RemoteSite, 'id' >,
	domain: string
): Promise< void > {
	await request( sprintf( __( 'Failed to make %s the primary domain' ), domain ), () =>
		wpcomClient( token ).req.post( {
			path: `/sites/${ site.id }/domains/primary`,
			apiNamespace: 'rest/v1.1',
			body: { domain },
		} )
	);
}

async function cartProductFor(
	token: string,
	order: DomainCartOrder,
	onItsOwn: boolean
): Promise< CartProduct > {
	const { domain, kind, authCode } = order;
	if ( kind === 'connect' ) {
		if ( onItsOwn ) {
			throw new RemoteSiteError(
				sprintf( __( 'Connecting %s needs a site hosted by WordPress.com.' ), domain ),
				'domains'
			);
		}
		return { product_slug: 'domain_map', meta: domain };
	}

	const availability = await getAvailability( token, domain );
	if ( ! kindsOf( availability ).includes( kind ) ) {
		throw new RemoteSiteError(
			kind === 'register'
				? sprintf( __( '%s can’t be registered.' ), domain )
				: sprintf( __( '%s can’t be transferred.' ), domain ),
			'domains'
		);
	}
	const privacy = Boolean( availability.supports_privacy );
	const extra = {
		privacy,
		privacy_available: privacy,
		...( onItsOwn && { isDomainOnlySitelessCheckout: true } ),
	};
	if ( kind === 'register' ) {
		return {
			...( availability.product_id && { product_id: availability.product_id } ),
			product_slug: availability.product_slug ?? 'domain_reg',
			meta: domain,
			extra,
		};
	}

	if ( ! authCode ) {
		throw new RemoteSiteError(
			sprintf( __( 'Transferring %s needs the authorization code from its registrar.' ), domain ),
			'domains'
		);
	}
	const check = await request( __( 'Failed to check the authorization code' ), () =>
		wpcomClient( token ).req.get(
			{
				path: `/domains/${ encodeURIComponent( domain ) }/inbound-transfer-check-auth-code`,
				apiNamespace: 'rest/v1.1',
			},
			{ auth_code: authCode }
		)
	);
	if ( ! z.object( { success: z.boolean() } ).catch( { success: false } ).parse( check ).success ) {
		throw new RemoteSiteError(
			sprintf( __( 'The authorization code for %s is not valid.' ), domain ),
			'domains'
		);
	}
	return {
		product_slug: 'domain_transfer',
		meta: domain,
		extra: { ...extra, auth_code: authCode },
	};
}

export async function addDomainToCart(
	token: string,
	site: Pick< RemoteSite, 'id' | 'url' > | undefined,
	order: DomainCartOrder
): Promise< { checkoutUrl: string } > {
	const cartKey = site?.id ?? NO_SITE;
	const [ unattributed, cart ] = await Promise.all( [
		cartProductFor( token, order, ! site ),
		getCart( token, cartKey ),
	] );
	const product = {
		...unattributed,
		extra: {
			...unattributed.extra,
			...( order.source && { source: order.source } ),
			...( order.aiSessionId && { ai_session_id: order.aiSessionId } ),
		},
	};
	const inCart = cart.products.some(
		( existing ) =>
			existing.product_slug === product.product_slug &&
			existing.meta?.toLowerCase() === order.domain.toLowerCase()
	);
	if ( ! inCart ) {
		// The cart takes every product each time: the ones it holds stay in it.
		const products = [ ...cart.products, product ].map(
			( { product_id, product_slug, meta, volume, quantity, extra } ) => ( {
				...( product_id && { product_id } ),
				product_slug,
				...( meta && { meta } ),
				...( volume && { volume } ),
				...( quantity && { quantity } ),
				...( extra && { extra } ),
			} )
		);
		await request( sprintf( __( 'Failed to add %s to the cart' ), order.domain ), () =>
			wpcomClient( token ).req.post( {
				path: `/me/shopping-cart/${ cartKey }`,
				apiNamespace: 'rest/v1.1',
				body: {
					...( ! site && { blog_id: 0, cart_key: NO_SITE } ),
					products,
					coupon: cart.coupon,
					temporary: false,
					...( cart.tax && { tax: { location: cart.tax.location } } ),
				},
			} )
		);
	}
	return {
		checkoutUrl: site
			? `https://wordpress.com/checkout/${ siteSlug( site.url ) }`
			: `https://wordpress.com/checkout/${ NO_SITE }?isDomainOnly=1&signup=0`,
	};
}
