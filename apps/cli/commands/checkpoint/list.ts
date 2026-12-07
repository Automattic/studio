import { __, sprintf } from '@wordpress/i18n';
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
			/* translators: 1: a Studio Code prompt, 2: the title of its chat */
			return sprintf( __( '“%1$s” in %2$s' ), origin.prompt, origin.chatTitle );
		case 'manual':
			return origin.name ?? __( 'Saved by hand' );
		case 'pull':
			return __( 'Before pull' );
		case 'import':
			return __( 'Before import' );
		case 'restore':
			return __( 'Before restore' );
	}
}

function formatBytes( bytes: number ): string {
	const [ unit, size ] =
		bytes >= 1024 ** 3
			? [ 'gigabyte', bytes / 1024 ** 3 ]
			: bytes >= 1024 ** 2
			? [ 'megabyte', bytes / 1024 ** 2 ]
			: [ 'kilobyte', bytes / 1024 ];
	return new Intl.NumberFormat( undefined, {
		style: 'unit',
		unit,
		maximumFractionDigits: 1,
	} ).format( size );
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
		head: [ __( 'ID' ), __( 'Date' ), __( 'Origin' ), __( 'Deleting it frees' ) ],
		wordWrap: true,
		wrapOnWordBoundary: false,
		colWidths: getColumnWidths( [ 0.14, 0.26, 0.34, 0.26 ] ),
		style: { head: [], border: [] },
	} );
	for ( const checkpoint of checkpoints ) {
		table.push( [
			checkpoint.id,
			format( new Date( checkpoint.createdAt ), 'yyyy-MM-dd HH:mm' ),
			describeOrigin( checkpoint.origin ),
			formatBytes( checkpoint.frees ),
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
