import { shell, IpcMainInvokeEvent, Notification } from 'electron';
import * as Sentry from '@sentry/electron/main';
import { readSite } from '@studio/common/sites/site-path';
import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { bumpStat, getImporterMetric, StatsGroup, StatsMetric } from 'src/lib/bump-stats';
import { executeExportCliCommand } from 'src/modules/cli/lib/execute-export-command';
import { executeImportCliCommand } from 'src/modules/cli/lib/execute-import-command';

const errorSchema = z.object( { message: z.string() } );

const EXPECTED_IMPORT_ERROR_SUBSTRINGS = [
	'No suitable importer found for the provided backup contents',
	'No suitable backup handler found for the provided backup file',
];

function isExpectedImportError( error: unknown ): boolean {
	const parsed = errorSchema.safeParse( error );
	if ( ! parsed.success ) {
		return false;
	}
	return EXPECTED_IMPORT_ERROR_SUBSTRINGS.some( ( substring ) =>
		parsed.data.message.includes( substring )
	);
}

type ImportOptions = {
	alwaysStartServer?: boolean;
	suppressTracksEvent?: boolean;
};

export async function importSite(
	_event: IpcMainInvokeEvent,
	siteId: string,
	importArchivePath: string,
	options: ImportOptions = {}
): Promise< void > {
	const site = await readSite( siteId );
	if ( ! site ) {
		throw new Error( 'Site not found.' );
	}

	const { alwaysStartServer = false, suppressTracksEvent = false } = options;

	const args = [ 'import', '--path', site.path, importArchivePath ];

	if ( alwaysStartServer ) {
		args.push( '--start-server' );
	}

	if ( suppressTracksEvent ) {
		args.push( '--suppress-tracks-event' );
	}

	const eventEmitter = executeImportCliCommand( site.id, args );

	return new Promise< void >( ( resolve, reject ) => {
		eventEmitter.on( 'completed', ( { importerType } ) => {
			bumpStat( StatsGroup.STUDIO_IMPORT, getImporterMetric( importerType ) );
			resolve();
		} );

		eventEmitter.on( 'failed', ( { error, displayError } ) => {
			bumpStat( StatsGroup.STUDIO_IMPORT, StatsMetric.FAILURE );

			if ( ! isExpectedImportError( displayError ) ) {
				Sentry.captureException( displayError );
			}

			reject( error );
		} );
	} );
}

type ExportOptions = {
	mode: 'full' | 'content' | 'db';
	showItemInFolder?: boolean;
	showNotification?: boolean;
};

export async function exportSite(
	_event: IpcMainInvokeEvent,
	siteId: string,
	destinationPath: string,
	options: ExportOptions
): Promise< void > {
	const site = await readSite( siteId );
	if ( ! site ) {
		throw new Error( 'Site not found.' );
	}

	const { mode, showItemInFolder = false, showNotification = false } = options;

	const eventEmitter = executeExportCliCommand( site.id, [
		'export',
		'--path',
		site.path,
		destinationPath,
		'--mode',
		mode,
	] );

	return new Promise< void >( ( resolve, reject ) => {
		eventEmitter.on( 'completed', () => {
			bumpStat(
				StatsGroup.STUDIO_EXPORT,
				mode === 'db' ? StatsMetric.DATABASE_ONLY : StatsMetric.FULL_SITE
			);

			if ( showNotification ) {
				const notification = new Notification( {
					title: site.name,
					body: __( 'Export completed' ),
				} );
				notification.show();
			}

			if ( showItemInFolder ) {
				shell.showItemInFolder( destinationPath );
			}

			resolve();
		} );

		eventEmitter.on( 'failed', ( { error, displayError } ) => {
			bumpStat( StatsGroup.STUDIO_EXPORT, StatsMetric.FAILURE );
			Sentry.captureException( displayError );
			reject( error );
		} );
	} );
}
