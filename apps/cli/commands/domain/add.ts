import { __, sprintf } from '@wordpress/i18n';
import { openBrowser } from 'cli/lib/browser';
import {
	cartSite,
	domainsConfig,
	formatOption,
	priceLabel,
	kindLabel,
	remote,
	remoteSiteOption,
	resolveDomainSite,
	runAndPrint,
	wpcomDomains,
} from 'cli/lib/domains';
import { password, select } from 'cli/lib/prompts';
import { Logger, LoggerError } from 'cli/logger';
import { StudioArgv } from 'cli/types';
import type { DomainAvailability, DomainKind, DomainOrder } from '@studio/providers';

function describeKind( kind: DomainKind ): string {
	switch ( kind ) {
		case 'register':
			return __( 'Register it' );
		case 'transfer':
			return __( 'Transfer it to WordPress.com from its current registrar' );
		case 'connect':
			return __( 'Connect it: keep it at its registrar and point it at the site' );
	}
}

async function chooseKind(
	availability: DomainAvailability,
	requested: DomainKind | undefined,
	ask: ( ( domain: string, kinds: DomainKind[] ) => Promise< DomainKind > ) | undefined
): Promise< DomainKind > {
	const { domain, kinds, reason } = availability;
	if ( requested ) {
		if ( ! kinds.includes( requested ) ) {
			throw new LoggerError(
				sprintf(
					/* translators: 1: a domain. 2: how it would be added: Register, Transfer or Connect. */
					__( '%1$s can’t be added this way: %2$s.' ),
					domain,
					kindLabel( requested )
				)
			);
		}
		return requested;
	}
	if ( ! kinds.length ) {
		throw new LoggerError(
			sprintf( __( '%1$s isn’t available (%2$s).' ), domain, reason ?? __( 'unknown reason' ) )
		);
	}
	if ( kinds[ 0 ] === 'register' || kinds.length === 1 ) {
		return kinds[ 0 ];
	}
	if ( ! ask ) {
		throw new LoggerError(
			sprintf(
				__(
					'%s is already registered. Transfer it to WordPress.com (--transfer), or connect it to the site and keep it at its registrar (--connect).'
				),
				domain
			)
		);
	}
	return ask( domain, kinds );
}

/**
 * Puts a domain in the WordPress.com cart and returns the checkout that buys it: the cart of the
 * site named, or the cart of domains on their own for no site or one WordPress.com doesn't host.
 * Nothing here pays. `chooseKind` and `askAuthCode` ask the user, when someone can answer.
 */
export async function runCommand( options: {
	domain: string;
	kind?: DomainKind;
	authCode?: string;
	remoteSite?: string;
	sitePath: string;
	chooseKind?: ( domain: string, kinds: DomainKind[] ) => Promise< DomainKind >;
	askAuthCode?: ( domain: string ) => Promise< string >;
	logger?: Logger< string >;
	// Who sold the domain, recorded on the purchase: the agent passes its client and session.
	attribution?: { source: string; aiSessionId?: string };
} ): Promise< DomainOrder > {
	const logger = options.logger ?? new Logger< string >();
	try {
		const config = await domainsConfig();
		const site = await resolveDomainSite( config, options.sitePath, options.remoteSite, {
			required: false,
		} );
		const cart = cartSite( site );
		if ( options.kind === 'connect' && ! cart ) {
			throw new LoggerError(
				__(
					'Connecting points a domain at a site hosted by WordPress.com. For a site hosted elsewhere, set the domain’s DNS at its registrar.'
				)
			);
		}

		logger.reportStart( 'check', sprintf( __( 'Checking %s…' ), options.domain ) );
		const availability = await remote( __( 'Failed to check the domain' ), () =>
			wpcomDomains.check( config, options.domain, cart )
		);
		const kinds = cart
			? availability.kinds
			: availability.kinds.filter( ( option ) => option !== 'connect' );
		if ( availability.kinds.length && ! kinds.length ) {
			throw new LoggerError(
				sprintf(
					__(
						'%s is registered elsewhere and can’t be transferred to WordPress.com. Set its DNS at its registrar.'
					),
					availability.domain
				)
			);
		}
		const kind = await chooseKind( { ...availability, kinds }, options.kind, options.chooseKind );
		let authCode: string | undefined;
		if ( kind === 'transfer' ) {
			authCode = options.authCode ?? ( await options.askAuthCode?.( availability.domain ) );
			if ( ! authCode ) {
				throw new LoggerError(
					sprintf(
						__(
							'Transferring %s needs the authorization code from its current registrar (--auth-code).'
						),
						availability.domain
					)
				);
			}
		}

		logger.reportStart( 'cart', sprintf( __( 'Adding %s to the cart…' ), availability.domain ) );
		const { checkoutUrl } = await remote( __( 'Failed to add the domain to the cart' ), () =>
			wpcomDomains.addToCart( config, cart, {
				domain: availability.domain,
				kind,
				authCode,
				...( options.attribution ?? { source: 'studio-cli' } ),
			} )
		);
		const priced = kind !== 'connect';
		return {
			domain: availability.domain,
			kind,
			...( site && { site } ),
			onItsOwn: ! cart,
			...( priced && availability.price && { price: availability.price } ),
			...( priced && availability.renewalPrice && { renewalPrice: availability.renewalPrice } ),
			...( kind === 'register' && availability.free && { free: true } ),
			checkoutUrl,
		};
	} finally {
		if ( logger.spinner.running ) {
			logger.spinner.stop();
		}
	}
}

function render( order: DomainOrder, opened: boolean ): string {
	return [
		order.onItsOwn
			? sprintf(
					__( 'Added %s to your WordPress.com cart, as a domain on its own.' ),
					order.domain
			  )
			: sprintf( __( 'Added %1$s to the cart of %2$s.' ), order.domain, order.site?.url ?? '' ),
		order.site?.hostedElsewhere
			? sprintf(
					__(
						'%s isn’t hosted by WordPress.com. Once you own the domain, point it at the site’s host with `studio domain dns` or `studio domain nameservers`.'
					),
					order.site.url
			  )
			: '',
		order.free
			? __( 'The site’s plan pays for its first year.' )
			: order.price
			? sprintf( __( 'Price: %s.' ), priceLabel( { ...order, kinds: [ order.kind ] } ) )
			: '',
		opened
			? __( 'Opening WordPress.com checkout. If your browser didn’t open, use the link below:' )
			: __( 'Complete the purchase at WordPress.com checkout:' ),
		order.checkoutUrl,
	]
		.filter( Boolean )
		.join( '\n' );
}

export const registerCommand = ( yargs: StudioArgv ) =>
	yargs.command( {
		command: 'add <domain>',
		describe: __(
			'Get a domain on WordPress.com, for a WordPress.com site or on its own: adds it to the cart and opens checkout'
		),
		builder: ( yargs ) =>
			yargs
				.positional( 'domain', {
					type: 'string',
					demandOption: true,
					description: __( 'The domain, such as example.com' ),
				} )
				.option( 'transfer', {
					type: 'boolean',
					description: __( 'Move a domain you own from its current registrar' ),
					conflicts: 'connect',
				} )
				.option( 'auth-code', {
					type: 'string',
					implies: 'transfer',
					description: __( 'The authorization code the current registrar gives for a transfer' ),
				} )
				.option( 'connect', {
					type: 'boolean',
					description: __( 'Point a domain you own at the site, keeping it at its registrar' ),
				} )
				.option( 'open', {
					type: 'boolean',
					default: true,
					description: __( 'Open checkout in the browser. Use --no-open to print its link only' ),
				} )
				.option( 'remote-site', remoteSiteOption )
				.option( 'source', {
					type: 'string',
					hidden: true,
					description: __( 'The Studio surface that sold the domain, such as studio-app' ),
					coerce: ( value?: string ) => {
						if ( value !== undefined && ! /^[a-z][a-z0-9-]*$/.test( value ) ) {
							throw new Error( __( 'The source is lowercase words joined by dashes.' ) );
						}
						return value;
					},
				} )
				.option( 'format', formatOption ),
		handler: async ( argv ) => {
			const opened = argv.open && process.stdout.isTTY && argv.format === 'table';
			await runAndPrint(
				argv.format,
				__( 'Failed to add the domain' ),
				async () => {
					const order = await runCommand( {
						domain: argv.domain,
						kind: argv.transfer ? 'transfer' : argv.connect ? 'connect' : undefined,
						authCode: argv.authCode,
						remoteSite: argv.remoteSite,
						sitePath: argv.path,
						...( argv.source && { attribution: { source: argv.source } } ),
						...( process.stdin.isTTY && {
							chooseKind: ( domain, kinds ) =>
								select( {
									message: sprintf(
										__( '%s is already registered. How do you want to add it?' ),
										domain
									),
									choices: kinds.map( ( kind ) => ( { name: describeKind( kind ), value: kind } ) ),
								} ),
							askAuthCode: ( domain ) =>
								password( {
									message: sprintf(
										__( 'Authorization code for %s from its current registrar:' ),
										domain
									),
								} ),
						} ),
					} );
					if ( opened ) {
						await openBrowser( order.checkoutUrl ).catch( () => undefined );
					}
					return order;
				},
				( order ) => render( order, opened )
			);
		},
	} );
