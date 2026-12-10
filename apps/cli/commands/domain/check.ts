import { __ } from '@wordpress/i18n';
import {
	addDomainHint,
	cartSite,
	domainsConfig,
	formatOption,
	priceLabel,
	kindLabel,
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
	domains: string[];
	remoteSite?: string;
	sitePath: string;
} ): Promise< DomainAvailability[] > {
	const config = await domainsConfig();
	const site = await resolveDomainSite( config, options.sitePath, options.remoteSite, {
		required: false,
	} );
	const results = await Promise.all(
		options.domains.map( ( domain ) =>
			remote( __( 'Failed to check the domain' ), () =>
				wpcomDomains.check( config, domain, cartSite( site ) )
			)
		)
	);
	await recordTracksEvent( TRACKS_EVENTS.DOMAIN_SEARCH, {
		action: 'check',
		results: results.length,
		available: results.filter( ( result ) => result.kinds.length ).length,
	} );
	return results;
}

function render( results: DomainAvailability[], remoteSite?: string ): string {
	const table = renderTable(
		[ __( 'Domain' ), __( 'Options' ), __( 'Price' ), __( 'Note' ) ],
		results.map( ( result ) => [
			result.domain,
			result.kinds.length ? result.kinds.map( kindLabel ).join( ', ' ) : __( 'Not available' ),
			priceLabel( result ),
			result.free ? __( 'Free for the first year with the site’s plan' ) : result.reason ?? '',
		] )
	);
	return results.some( ( result ) => result.kinds.length )
		? `${ table }\n${ addDomainHint( remoteSite ) }`
		: table;
}

export const registerCommand = ( yargs: StudioArgv ) =>
	yargs.command( {
		command: 'check <domains..>',
		describe: __(
			'Show whether domains can be registered, transferred or connected, and their price'
		),
		builder: ( yargs ) =>
			yargs
				.positional( 'domains', {
					type: 'string',
					array: true,
					demandOption: true,
					description: __( 'Domains to check, such as example.com' ),
				} )
				.option( 'remote-site', remoteSiteOption )
				.option( 'format', formatOption ),
		handler: async ( argv ) => {
			await runAndPrint(
				argv.format,
				__( 'Failed to check the domain' ),
				() =>
					runCommand( {
						domains: argv.domains,
						remoteSite: argv.remoteSite,
						sitePath: argv.path,
					} ),
				( results ) => render( results, argv.remoteSite )
			);
		},
	} );
