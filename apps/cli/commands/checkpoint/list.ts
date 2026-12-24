import { __ } from '@wordpress/i18n';
import CliTable3 from 'cli-table3';
import { format } from 'date-fns/format';
import { listCheckpoints } from 'cli/lib/checkpoints';
import { getSiteByFolder } from 'cli/lib/cli-config/sites';
import { getColumnWidths } from 'cli/lib/utils';
import { Logger, LoggerError } from 'cli/logger';
import { StudioArgv } from 'cli/types';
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
export async function runCommand( siteFolder: string, outputFormat: 'table' | 'json' ) {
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
						: new LoggerError( __( 'Failed to list checkpoints' ), error )
				);
			}
		},
	} );
};
