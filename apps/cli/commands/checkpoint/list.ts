import { __, sprintf } from '@wordpress/i18n';
import CliTable3 from 'cli-table3';
import { format } from 'date-fns/format';
import { listCheckpoints } from 'cli/lib/checkpoints';
import { getSiteByFolder } from 'cli/lib/cli-config/sites';
import { toLoggerError } from 'cli/lib/sync-api';
import { getColumnWidths } from 'cli/lib/utils';
import { Logger } from 'cli/logger';
import { StudioArgv } from 'cli/types';
import { describeContents, remoteCheckpoints } from './remote';
import type { Checkpoint } from '@studio/common/sites/checkpoints';

const logger = new Logger< string >();

function describeOrigin( origin: Checkpoint[ 'origin' ] ): string {
	switch ( origin.kind ) {
		case 'prompt':
			return origin.prompt;
		case 'manual':
			return origin.name?.trim() || __( 'Manual checkpoint' );
		case 'pull':
			return __( 'Before pull' );
		case 'import':
			return __( 'Before import' );
		case 'restore':
			return __( 'Before restore' );
	}
}

/** Prints the site's checkpoints, newest first, as a table or as JSON. */
export async function runCommand(
	siteFolder: string,
	outputFormat: 'table' | 'json',
	remoteSite?: string
) {
	if ( remoteSite !== undefined ) {
		const { checkpoints, resolve } = remoteCheckpoints( remoteSite );
		const { config, remote } = await resolve( await getSiteByFolder( siteFolder ) );
		const backups = await checkpoints.list( config, remote );
		logger.reportResult( backups );
		if ( outputFormat === 'json' ) {
			console.log( JSON.stringify( backups ) );
		} else if ( ! backups.length ) {
			console.log( __( 'No server checkpoints' ) );
		} else {
			const table = new CliTable3( {
				head: [ __( 'ID' ), __( 'Date' ), __( 'Contents' ) ],
				wordWrap: true,
				// Wide enough for a whole ID and date, which `checkpoint restore` needs copied exactly.
				colWidths: [ 20, 18, getColumnWidths( [ 0.24, 0.26, 0.5 ] )[ 2 ] ],
				style: { head: [], border: [] },
			} );
			for ( const backup of backups ) {
				const details = [
					backup.savedBefore &&
						( backup.savedBefore === 'restore' ? __( 'Before restore' ) : __( 'Before push' ) ),
					backup.unknownOrigin &&
						sprintf(
							/* translators: %s: path to the server checkpoint folder */
							__( 'Unknown origin: %s' ),
							backup.unknownOrigin.path
						),
					describeContents( backup ),
				]
					.filter( Boolean )
					.join( '\n' );
				table.push( [
					backup.id,
					format( new Date( backup.createdAt ), 'yyyy-MM-dd HH:mm' ),
					details,
				] );
			}
			console.log( table.toString() );
		}
		return;
	}
	const site = await getSiteByFolder( siteFolder );
	const checkpoints = await listCheckpoints( site.id );
	logger.reportResult( checkpoints );
	if ( outputFormat === 'json' ) {
		console.log( JSON.stringify( checkpoints ) );
		return;
	}
	if ( ! checkpoints.length ) {
		console.log( __( 'No checkpoints' ) );
		return;
	}
	const table = new CliTable3( {
		head: [ __( 'ID' ), __( 'Date' ), __( 'Origin' ) ],
		wordWrap: true,
		wrapOnWordBoundary: false,
		colWidths: getColumnWidths( [ 0.14, 0.26, 0.6 ] ),
		style: { head: [], border: [] },
	} );
	for ( const checkpoint of checkpoints ) {
		table.push( [
			checkpoint.id,
			format( new Date( checkpoint.createdAt ), 'yyyy-MM-dd HH:mm' ),
			describeOrigin( checkpoint.origin ),
		] );
	}
	console.log( table.toString() );
}

export const registerCommand = ( yargs: StudioArgv ) => {
	return yargs.command( {
		command: 'list',
		describe: __( 'List the site’s checkpoints' ),
		builder: ( yargs ) =>
			yargs
				.option( 'remote-site', {
					type: 'string',
					description: __( 'List checkpoints on a connected remote site' ),
				} )
				.option( 'format', {
					type: 'string',
					choices: [ 'table', 'json' ] as const,
					default: 'table' as const,
					description: __( 'Output format' ),
				} ),
		handler: async ( argv ) => {
			try {
				await runCommand( argv.path, argv.format, argv.remoteSite );
			} catch ( error ) {
				logger.reportError( toLoggerError( error, __( 'Failed to list checkpoints' ) ) );
			}
		},
	} );
};
