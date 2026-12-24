import { listSiteEmails, type SiteEmailAddress } from '@studio/common/sites/site-email';
import { __ } from '@wordpress/i18n';
import CliTable3 from 'cli-table3';
import { format } from 'date-fns/format';
import { getSiteByFolder } from 'cli/lib/cli-config/sites';
import { Logger, LoggerError } from 'cli/logger';
import { StudioArgv } from 'cli/types';

const logger = new Logger< string >();

export function formatAddresses( addresses: SiteEmailAddress[] ): string {
	return addresses
		.map( ( { name, address } ) => ( name ? `${ name } <${ address }>` : address ) )
		.join( ', ' );
}

/** Prints the email the site sent, newest first, as a table or as JSON. */
export async function runCommand( siteFolder: string, outputFormat: 'table' | 'json' ) {
	const site = await getSiteByFolder( siteFolder );
	const emails = await listSiteEmails( site.id );
	logger.reportResult( emails );
	if ( outputFormat === 'json' ) {
		console.log( JSON.stringify( emails ) );
		return;
	}
	if ( ! emails.length ) {
		console.log( __( 'This site has sent no email' ) );
		return;
	}
	const table = new CliTable3( {
		// Columns as wide as their content: a wrapped ID can't be copied into `studio email show`.
		head: [ __( 'Date' ), __( 'To' ), __( 'Subject' ), __( 'ID' ) ],
		style: { head: [], border: [] },
	} );
	for ( const email of emails ) {
		table.push( [
			format( new Date( email.date ), 'yyyy-MM-dd HH:mm' ),
			formatAddresses( email.to ),
			email.subject,
			email.id,
		] );
	}
	console.log( table.toString() );
}

export const registerCommand = ( yargs: StudioArgv ) => {
	return yargs.command( {
		command: 'list',
		describe: __( 'List the email the site sent' ),
		builder: ( yargs ) =>
			yargs.option( 'format', {
				type: 'string',
				choices: [ 'table', 'json' ] as const,
				default: 'table' as const,
				description: __( 'Output format' ),
			} ),
		handler: async ( argv ) => {
			try {
				await runCommand( argv.path, argv.format );
			} catch ( error ) {
				logger.reportError(
					error instanceof LoggerError
						? error
						: new LoggerError( __( 'Failed to list the site’s email' ), error )
				);
			}
		},
	} );
};
