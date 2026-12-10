import { getProviderServices } from '@studio/providers/services';
import { __, sprintf } from '@wordpress/i18n';
import CliTable3 from 'cli-table3';
import { getSiteByFolder } from 'cli/lib/cli-config/sites';
import { toLoggerError } from 'cli/lib/sync-api';
import { chooseConnectedSite, connectedSites } from 'cli/lib/sync-site-picker';
import { requireAuthToken } from 'cli/lib/wpcom-auth';
import { Logger, LoggerError } from 'cli/logger';
import type { DomainAvailability, DomainKind, DomainSite } from '@studio/providers';

export type OutputFormat = 'table' | 'json';

// WordPress.com is the one provider that sells domains.
export const wpcomDomains = getProviderServices( 'wpcom' ).sites!.domains!;

export async function domainsConfig() {
	return { token: ( await requireAuthToken() ).accessToken };
}

export async function remote< T >( fallback: string, run: () => Promise< T > ): Promise< T > {
	try {
		return await run();
	} catch ( error ) {
		throw toLoggerError( error, fallback );
	}
}

/**
 * The WordPress.com site a domain command acts on: the one `--remote-site` names, or the one the
 * local site at `sitePath` is connected to. Without either, `required: false` resolves to
 * undefined.
 */
export async function resolveDomainSite(
	config: { token: string },
	sitePath: string,
	identifier: string | undefined,
	{ required = true } = {}
): Promise< DomainSite | undefined > {
	const find = ( site: string ) =>
		remote( __( 'Failed to find the WordPress.com site' ), () =>
			wpcomDomains.find( config, site )
		);
	if ( identifier ) {
		return find( identifier );
	}
	const localSite = await getSiteByFolder( sitePath ).catch( () => undefined );
	const connected = localSite ? await connectedSites( 'wpcom', localSite.id ) : [];
	if ( connected.length ) {
		return find( String( ( await chooseConnectedSite( 'wpcom', connected ) ).site.id ) );
	}
	if ( ! required ) {
		return undefined;
	}
	throw new LoggerError(
		__(
			'Choose a WordPress.com site with `--remote-site <ID or address>`, or run this in a Studio site connected to one.'
		)
	);
}

// The site whose cart buys a domain. A site WordPress.com doesn't host has none: its domains are
// bought on their own and pointed at its host.
export function cartSite( site: DomainSite | undefined ): DomainSite | undefined {
	return site?.hostedElsewhere ? undefined : site;
}

export const remoteSiteOption = {
	type: 'string',
	description: __(
		'The WordPress.com site, by its ID or address. Defaults to the site this local site is connected to'
	),
} as const;

function printResult( format: OutputFormat, value: unknown, renderTable: () => string ): void {
	if ( format === 'json' ) {
		console.log( JSON.stringify( value ) );
		new Logger< string >().reportResult( value );
		return;
	}
	console.log( renderTable() );
}

export function kindLabel( kind: DomainKind ): string {
	switch ( kind ) {
		case 'register':
			return __( 'Register' );
		case 'transfer':
			return __( 'Transfer' );
		case 'connect':
			return __( 'Connect' );
	}
}

export function priceLabel( { price, renewalPrice }: DomainAvailability ): string {
	if ( ! price ) {
		return '';
	}
	return renewalPrice && renewalPrice !== price
		? sprintf(
				/* translators: 1: a first-year price, such as €2.10. 2: the yearly price after it. */
				__( '%1$s the first year, then %2$s a year' ),
				price,
				renewalPrice
		  )
		: sprintf( __( '%s a year' ), price );
}

export function renderTable( head: string[], rows: string[][] ): string {
	const table = new CliTable3( { head, style: { head: [], border: [] } } );
	table.push( ...rows );
	return table.toString();
}

function reportFailure( error: unknown, fallback: string ): void {
	new Logger< string >().reportError(
		error instanceof LoggerError ? error : new LoggerError( fallback, error )
	);
}

// The next step after a list of domains: the command that puts one in the cart of the same site.
export function addDomainHint( remoteSite?: string ): string {
	const command = remoteSite
		? `studio domain add <domain> --remote-site ${ remoteSite }`
		: 'studio domain add <domain>';
	return sprintf(
		/* translators: %s: a command, such as `studio domain add <domain>`. */
		__( 'To buy one, run `%s`: it adds the domain to your cart and gives you the checkout link.' ),
		command
	);
}

// Runs a domain command for the terminal: prints its result, or reports why it failed.
export async function runAndPrint< T >(
	format: OutputFormat,
	fallback: string,
	run: () => Promise< T >,
	render: ( result: T ) => string
): Promise< void > {
	try {
		const result = await run();
		printResult( format, result, () => render( result ) );
	} catch ( error ) {
		reportFailure( error, fallback );
	}
}

export const formatOption = {
	type: 'string',
	choices: [ 'table', 'json' ] as const,
	default: 'table' as const,
	description: __( 'Output format' ),
} as const;
