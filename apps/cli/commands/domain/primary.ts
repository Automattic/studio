import { __, sprintf } from '@wordpress/i18n';
import {
	domainsConfig,
	formatOption,
	remote,
	remoteSiteOption,
	resolveDomainSite,
	runAndPrint,
	wpcomDomains,
} from 'cli/lib/domains';
import { recordTracksEvent, TRACKS_EVENTS } from 'cli/lib/tracks';
import { LoggerError } from 'cli/logger';
import { StudioArgv } from 'cli/types';
import type { DomainSite } from '@studio/providers';

export async function runCommand( options: {
	domain: string;
	remoteSite?: string;
	sitePath: string;
} ): Promise< { domain: string; site: DomainSite } > {
	const config = await domainsConfig();
	const site = ( await resolveDomainSite( config, options.sitePath, options.remoteSite ) )!;
	if ( site.hostedElsewhere ) {
		throw new LoggerError(
			sprintf(
				__(
					'%s isn’t hosted by WordPress.com: its host sets its primary domain. Point the domain at it with `studio domain dns` or `studio domain nameservers`.'
				),
				site.url
			)
		);
	}
	await remote( __( 'Failed to change the primary domain' ), () =>
		wpcomDomains.setPrimary( config, site, options.domain )
	);
	await recordTracksEvent( TRACKS_EVENTS.DOMAIN_CHANGE, { action: 'primary' } );
	return { domain: options.domain, site };
}

export const registerCommand = ( yargs: StudioArgv ) =>
	yargs.command( {
		command: 'primary <domain>',
		describe: __( 'Make a domain the address a WordPress.com site shows under' ),
		builder: ( yargs ) =>
			yargs
				.positional( 'domain', {
					type: 'string',
					demandOption: true,
					description: __( 'One of the site’s domains, such as example.com' ),
				} )
				.option( 'remote-site', remoteSiteOption )
				.option( 'format', formatOption ),
		handler: async ( argv ) => {
			await runAndPrint(
				argv.format,
				__( 'Failed to change the primary domain' ),
				() =>
					runCommand( {
						domain: argv.domain,
						remoteSite: argv.remoteSite,
						sitePath: argv.path,
					} ),
				( { domain, site } ) =>
					sprintf(
						/* translators: 1: a domain, such as example.com. 2: a site's address. */
						__( '%1$s is now the primary domain of %2$s.' ),
						domain,
						site.url
					)
			);
		},
	} );
