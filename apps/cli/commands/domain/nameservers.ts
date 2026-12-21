import { __, sprintf } from '@wordpress/i18n';
import { domainsConfig, formatOption, remote, runAndPrint, wpcomDomains } from 'cli/lib/domains';
import { recordTracksEvent, TRACKS_EVENTS } from 'cli/lib/tracks';
import { LoggerError } from 'cli/logger';
import { StudioArgv } from 'cli/types';
import type { DomainNameservers } from '@studio/providers';

export async function runCommand( options: {
	domain: string;
	nameservers?: string[];
	wpcom?: boolean;
} ): Promise< DomainNameservers > {
	const config = await domainsConfig();
	const read = () =>
		remote( __( 'Failed to load the nameservers' ), () =>
			wpcomDomains.nameservers( config, options.domain )
		);
	const nameservers = await read();
	const wanted = options.wpcom ? nameservers.provider : options.nameservers ?? [];
	if ( ! wanted.length ) {
		return nameservers;
	}
	if ( wanted.length < 2 ) {
		throw new LoggerError( __( 'A domain needs at least two nameservers.' ) );
	}
	await remote( __( 'Failed to change the nameservers' ), () =>
		wpcomDomains.setNameservers( config, options.domain, wanted )
	);
	await recordTracksEvent( TRACKS_EVENTS.DOMAIN_CHANGE, {
		action: 'nameservers',
		target: options.wpcom ? 'wpcom' : 'host',
	} );
	return read();
}

export const registerCommand = ( yargs: StudioArgv ) =>
	yargs.command( {
		command: 'nameservers <domain> [nameservers..]',
		describe: __(
			'Show the nameservers of a domain registered with WordPress.com, or point it at a host’s'
		),
		builder: ( yargs ) =>
			yargs
				.positional( 'domain', {
					type: 'string',
					demandOption: true,
					description: __( 'The domain, such as example.com' ),
				} )
				.positional( 'nameservers', {
					type: 'string',
					array: true,
					description: __( 'The nameservers to use, such as the ones a host gives' ),
				} )
				.option( 'wpcom', {
					type: 'boolean',
					conflicts: 'nameservers',
					description: __( 'Use WordPress.com’s nameservers again' ),
				} )
				.option( 'format', formatOption )
				.option( 'path', { hidden: true } ),
		handler: async ( argv ) => {
			await runAndPrint(
				argv.format,
				__( 'Failed to change the nameservers' ),
				() =>
					runCommand( {
						domain: argv.domain,
						nameservers: argv.nameservers,
						wpcom: argv.wpcom,
					} ),
				( nameservers ) =>
					[
						...nameservers.current,
						nameservers.usesProvider
							? __( 'These are WordPress.com’s: it serves the domain’s DNS records.' )
							: sprintf(
									__(
										'The DNS records of %s are set where these nameservers are. WordPress.com’s DNS records take effect only with its own nameservers.'
									),
									argv.domain
							  ),
					].join( '\n' )
			);
		},
	} );
