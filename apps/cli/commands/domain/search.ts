import { __ } from '@wordpress/i18n';
import {
	addDomainHint,
	cartSite,
	domainsConfig,
	formatOption,
	priceLabel,
	remote,
	remoteSiteOption,
	renderTable,
	resolveDomainSite,
	runAndPrint,
	wpcomDomains,
} from 'cli/lib/domains';
import { recordTracksEvent, TRACKS_EVENTS } from 'cli/lib/tracks';
import { StudioArgv } from 'cli/types';
import type { DomainAvailability } from '@studio/providers';

export async function runCommand( options: {
	query: string;
	count?: number;
	tlds?: string[];
	remoteSite?: string;
	sitePath: string;
} ): Promise< DomainAvailability[] > {
	const config = await domainsConfig();
	const site = await resolveDomainSite( config, options.sitePath, options.remoteSite, {
		required: false,
	} );
	const domains = await remote( __( 'Failed to search for domains' ), () =>
		wpcomDomains.search( config, options.query, {
			count: options.count,
			tlds: options.tlds,
			site: cartSite( site ),
		} )
	);
	await recordTracksEvent( TRACKS_EVENTS.DOMAIN_SEARCH, {
		action: 'search',
		results: domains.length,
		available: domains.filter( ( domain ) => domain.kinds.length ).length,
	} );
	return domains;
}

function render( domains: DomainAvailability[], remoteSite?: string ): string {
	if ( ! domains.length ) {
		return __( 'No domains found.' );
	}
	const anyFree = domains.some( ( domain ) => domain.free );
	const table = renderTable(
		[ __( 'Domain' ), __( 'Price' ), ...( anyFree ? [ __( 'Note' ) ] : [] ) ],
		domains.map( ( domain ) => [
			domain.domain,
			priceLabel( domain ),
			...( anyFree
				? [ domain.free ? __( 'Free for the first year with the site’s plan' ) : '' ]
				: [] ),
		] )
	);
	return `${ table }\n${ addDomainHint( remoteSite ) }`;
}

export const registerCommand = ( yargs: StudioArgv ) =>
	yargs.command( {
		command: 'search <query..>',
		describe: __( 'Suggest available domains, with their prices' ),
		builder: ( yargs ) =>
			yargs
				.positional( 'query', {
					type: 'string',
					array: true,
					demandOption: true,
					description: __( 'Words to base the domains on, such as the site’s name' ),
				} )
				.option( 'count', {
					type: 'number',
					default: 10,
					description: __( 'How many domains to suggest' ),
				} )
				.option( 'tlds', {
					type: 'string',
					description: __( 'Only these endings, comma-separated, such as com,io' ),
					coerce: ( value?: string ) =>
						value
							?.split( ',' )
							.map( ( tld ) => tld.trim().replace( /^\./, '' ) )
							.filter( Boolean ),
				} )
				.option( 'remote-site', remoteSiteOption )
				.option( 'format', formatOption ),
		handler: async ( argv ) => {
			await runAndPrint(
				argv.format,
				__( 'Failed to search for domains' ),
				() =>
					runCommand( {
						query: argv.query.join( ' ' ),
						count: argv.count,
						tlds: argv.tlds,
						remoteSite: argv.remoteSite,
						sitePath: argv.path,
					} ),
				( domains ) => render( domains, argv.remoteSite )
			);
		},
	} );
