import { listSiteEmails, readSiteEmail } from '@studio/common/sites/site-email';
import { __, sprintf } from '@wordpress/i18n';
import { format } from 'date-fns/format';
import { formatAddresses } from 'cli/commands/email/list';
import { getSiteByFolder } from 'cli/lib/cli-config/sites';
import { Logger, LoggerError } from 'cli/logger';
import { StudioArgv } from 'cli/types';

const logger = new Logger< string >();

/**
 * Prints one email the site sent, the newest when no ID is given, as JSON or as its
 * headers and its text. An email with no text part shows its HTML.
 */
export async function runCommand(
	siteFolder: string,
	id: string | undefined,
	outputFormat: 'text' | 'json'
) {
	const site = await getSiteByFolder( siteFolder );
	const emailId = id ?? ( await listSiteEmails( site.id ) )[ 0 ]?.id;
	if ( ! emailId ) {
		throw new LoggerError( __( 'This site has sent no email' ) );
	}
	const saved = await readSiteEmail( site.id, emailId );
	if ( ! saved ) {
		throw new LoggerError(
			sprintf(
				/* translators: %s: the ID of an email */
				__( 'No email with the ID %s. Run `studio email list` to see the IDs.' ),
				emailId
			)
		);
	}
	// The message as sent holds every attachment, so it stays in the `.eml` file.
	const { source: _source, ...email } = saved;
	logger.reportResult( email );
	if ( outputFormat === 'json' ) {
		console.log( JSON.stringify( email ) );
		return;
	}
	const headers: [ string, string ][] = [
		[ __( 'Subject' ), email.subject ],
		[ __( 'From' ), email.from ? formatAddresses( [ email.from ] ) : '' ],
		[ __( 'To' ), formatAddresses( email.to ) ],
		[ __( 'Cc' ), formatAddresses( email.cc ) ],
		[ __( 'Reply-To' ), formatAddresses( email.replyTo ) ],
		[ __( 'Date' ), format( new Date( email.date ), 'yyyy-MM-dd HH:mm' ) ],
		[
			__( 'Attachments' ),
			email.attachments.map( ( { filename, mimeType } ) => filename ?? mimeType ).join( ', ' ),
		],
		[ __( 'ID' ), email.id ],
	];
	const lines = headers
		.filter( ( [ , value ] ) => value )
		.map( ( [ key, value ] ) => `${ key }: ${ value }` );
	console.log( [ ...lines, '', ( email.text ?? email.html ?? '' ).trim() ].join( '\n' ) );
}

export const registerCommand = ( yargs: StudioArgv ) => {
	return yargs.command( {
		command: 'show [id]',
		describe: __( 'Show an email the site sent, the newest one by default' ),
		builder: ( yargs ) =>
			yargs
				.positional( 'id', {
					type: 'string',
					description: __( 'ID of the email, as `studio email list` shows it' ),
				} )
				.option( 'format', {
					type: 'string',
					choices: [ 'text', 'json' ] as const,
					default: 'text' as const,
					description: __( 'Output format' ),
				} ),
		handler: async ( argv ) => {
			try {
				await runCommand( argv.path, argv.id, argv.format );
			} catch ( error ) {
				logger.reportError(
					error instanceof LoggerError
						? error
						: new LoggerError( __( 'Failed to show the email' ), error )
				);
			}
		},
	} );
};
