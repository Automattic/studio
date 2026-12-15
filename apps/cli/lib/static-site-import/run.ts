import fs from 'fs';
import { readImportReport } from './report';
import path from 'path';
import { updateConfig } from '@studio/common/lib/config/store';
import { SiteCommandLoggerAction as LoggerAction } from '@studio/common/logger-actions';
import { __, sprintf } from '@wordpress/i18n';
import { getSiteUrl } from 'cli/lib/cli-config/sites';
import { runWpCliCommand, type RunWpCliCommandOptions } from 'cli/lib/run-wp-cli-command';
import { SSI_PLUGIN_SLUG, type StaticSiteImportPlan } from 'cli/lib/static-site-import/source';
import { Logger, LoggerError } from 'cli/logger';
import type { ConfigSite } from '@studio/common/lib/config/schema';

export const STATIC_SITE_IMPORT_PROGRESS_INTERVAL_MS = 30_000;
const STATIC_SITE_IMPORT_DIR = '.studio-import';
const STATIC_SITE_IMPORT_RECEIPT_SCHEMA = 'static-site-importer/import-cli-receipt/v1';

type WpCliResult = { exitCode: number; stdout: string; stderr: string };
// The import staged in a site: its `--from` source and the command that imports it.
type StagedImport = { source: string; args: string[] };

function stagedImportPath( sitePath: string ): string {
	return path.join( sitePath, STATIC_SITE_IMPORT_DIR, 'import.json' );
}

function receiptPath( sitePath: string ): string {
	return path.join( sitePath, STATIC_SITE_IMPORT_DIR, 'receipt.json' );
}

export function staticSiteImportSourcePath( sitePath: string ): string {
	return path.join( sitePath, STATIC_SITE_IMPORT_DIR, 'source' );
}

function readJsonObject( filePath: string ): Record< string, unknown > | undefined {
	try {
		const value: unknown = JSON.parse( fs.readFileSync( filePath, 'utf-8' ) );
		return value && typeof value === 'object' && ! Array.isArray( value )
			? ( value as Record< string, unknown > )
			: undefined;
	} catch {
		return undefined;
	}
}

function readStagedImport( sitePath: string ): StagedImport | undefined {
	const staged = readJsonObject( stagedImportPath( sitePath ) );
	return typeof staged?.source === 'string' && Array.isArray( staged.args )
		? ( staged as StagedImport )
		: undefined;
}

/**
 * Whether `sitePath` holds an unfinished import of `sourceUrl`. Its staged source travels with
 * it, so resuming needs neither the original capture nor a new one.
 */
export function stagedUrlImport( sitePath: string, sourceUrl: string ): boolean {
	return (
		readStagedImport( sitePath )?.source === sourceUrl &&
		fs.existsSync( staticSiteImportSourcePath( sitePath ) )
	);
}

/** Whether `sitePath` holds an unfinished import of `source`, which re-running the command resumes. */
export function hasStagedImportOf( sitePath: string, source: string ): boolean {
	return readStagedImport( sitePath )?.source === source;
}

// Where `plan`'s source is staged in the site, so the WP-CLI runtime can read it.
function stagedSourcePath( sitePath: string, plan: StaticSiteImportPlan ): string {
	const directory = staticSiteImportSourcePath( sitePath );
	return fs.statSync( plan.sourcePath, { throwIfNoEntry: false } )?.isFile()
		? path.join( directory, path.basename( plan.sourcePath ) )
		: directory;
}

/** The `wp static-site-importer import <path>` command for `plan`, with only host facts. */
function importArgs( sitePath: string, plan: StaticSiteImportPlan ): string[] {
	return [
		'static-site-importer',
		'import',
		stagedSourcePath( sitePath, plan ),
		...( plan.siteTitle
			? [ `--name=${ plan.siteTitle }`, `--site-title=${ plan.siteTitle }` ]
			: [] ),
		// SSI records this as the source path, so the import names the user's source, not the staging copy.
		`--source-url=${ plan.source }`,
		'--overwrite',
		`--receipt=${ receiptPath( sitePath ) }`,
	];
}

function staticSiteImportReceiptError( receipt: Record< string, unknown > | undefined ): string {
	const response = receipt?.response as { error?: { code?: unknown; message?: unknown } };
	const error = response?.error;
	return [ error?.code, error?.message ]
		.filter( ( value ) => typeof value === 'string' && value )
		.join( ': ' );
}

function staticSiteImportProgressMessage( phase: 'import' | 'finalization', elapsedMs: number ) {
	const elapsedSeconds = Math.floor( elapsedMs / 1000 );
	return phase === 'import'
		? sprintf( __( 'Static site import… %d sec elapsed' ), elapsedSeconds )
		: sprintf( __( 'Finalization… %d sec elapsed' ), elapsedSeconds );
}

async function runWpCli(
	site: ConfigSite,
	args: string[],
	options: RunWpCliCommandOptions = {}
): Promise< WpCliResult > {
	await using command = await runWpCliCommand( site, args, options );
	const [ exitCode, stdout, stderr ] = await Promise.all( [
		command.response.exitCode,
		command.response.stdoutText,
		command.response.stderrText,
	] );
	return { exitCode, stdout, stderr };
}

function wpCliFailureDetail( { exitCode, stdout, stderr }: WpCliResult ): string {
	return stderr.trim() || stdout.trim() || sprintf( __( 'WP-CLI exited with code %d.' ), exitCode );
}

async function cleanupStaticSiteImporterPlugin(
	site: ConfigSite,
	logger: Logger< LoggerAction >
): Promise< boolean > {
	try {
		// `is-installed` exits non-zero when the plugin is absent, which keeps cleanup
		// idempotent across a rerun that already removed it.
		const installed = await runWpCli( site, [ 'plugin', 'is-installed', SSI_PLUGIN_SLUG ] );
		if ( installed.exitCode !== 0 ) {
			return true;
		}

		for ( const command of [
			[ 'deactivate', SSI_PLUGIN_SLUG, '--quiet' ],
			[ 'delete', SSI_PLUGIN_SLUG ],
		] ) {
			const result = await runWpCli( site, [ 'plugin', ...command ] );
			if ( result.exitCode !== 0 ) {
				throw new Error( wpCliFailureDetail( result ) );
			}
		}
		return true;
	} catch ( error ) {
		logger.reportError(
			new LoggerError(
				__(
					'Static Site Importer cleanup failed. The imported site and staged import were preserved.'
				),
				error
			),
			false
		);
		return false;
	}
}

// Without a name from the user, the site takes the title Static Site Importer gave it.
async function nameSiteFromImport( site: ConfigSite ): Promise< void > {
	try {
		const { exitCode, stdout } = await runWpCli( site, [ 'option', 'get', 'blogname' ] );
		const title = stdout.trim();
		if ( exitCode !== 0 || ! title || title === site.name ) {
			return;
		}
		await updateConfig( ( config ) => {
			const saved = config.sites.find( ( candidate ) => candidate.id === site.id );
			if ( saved ) {
				saved.name = title;
			}
		} );
		site.name = title;
	} catch {
		// The site keeps the name it was created with.
	}
}

function reportRetainedImportedSite( site: ConfigSite ): void {
	console.log( '' );
	console.log(
		site.running
			? __( 'The site is running and can be inspected.' )
			: __( 'The imported site was kept and can be inspected.' )
	);
	console.log( sprintf( __( 'Path: %s' ), site.path ) );
	console.log( sprintf( __( 'URL: %s' ), getSiteUrl( site ) ) );
	console.log( __( 'Re-run the same command to resume the import.' ) );
	console.log( '' );
}

/**
 * One static import into the site at `sitePath`, tracking how far it got so a failure keeps
 * whatever the import touched (the site and its staged import) for a rerun.
 */
export class StaticSiteImportRun {
	// `attempted` means the site now holds real import state, so failure handling must
	// preserve it (and the staged import) for a rerun instead of tearing the site down.
	private outcome: 'not-attempted' | 'attempted' | 'succeeded' = 'not-attempted';
	// A site already registered at this path owns its own staged import; never clean it up.
	private siteAlreadyExisted = false;

	constructor(
		private readonly sitePath: string,
		private readonly plan: StaticSiteImportPlan,
		private readonly logger: Logger< LoggerAction >,
		private readonly json = false
	) {}

	/** Records the site already registered at the path, and whether its staged import is this one. */
	canResumeOn( existingSite: ConfigSite | undefined ): existingSite is ConfigSite {
		this.siteAlreadyExisted = Boolean( existingSite );
		const staged = readStagedImport( this.sitePath );
		return Boolean(
			existingSite &&
				staged &&
				fs.existsSync( staticSiteImportSourcePath( this.sitePath ) ) &&
				JSON.stringify( staged.args ) === JSON.stringify( importArgs( this.sitePath, this.plan ) )
		);
	}

	async resume( site: ConfigSite ): Promise< void > {
		try {
			await this.run( site, true );
		} catch ( error ) {
			reportRetainedImportedSite( site );
			throw new LoggerError( __( 'Failed to import static site' ), error );
		}
	}

	async run( site: ConfigSite, resume = false ): Promise< void > {
		this.outcome = 'attempted';
		const { logger, plan } = this;
		const args = importArgs( site.path, plan );
		// A resumed run already verified its staged import in `canResumeOn`.
		if ( ! resume ) {
			fs.mkdirSync( path.dirname( stagedImportPath( site.path ) ), { recursive: true } );
			await fs.promises.cp( plan.sourcePath, stagedSourcePath( site.path, plan ), {
				recursive: true,
				errorOnExist: true,
				force: false,
			} );
			const staged: StagedImport = { source: plan.source, args };
			fs.writeFileSync( stagedImportPath( site.path ), JSON.stringify( staged ) );
		}
		fs.rmSync( receiptPath( site.path ), { force: true } );

		const startedAt = Date.now();
		logger.reportStart( LoggerAction.IMPORT_SITE, staticSiteImportProgressMessage( 'import', 0 ) );
		const progressTimer = setInterval( () => {
			logger.reportProgress( staticSiteImportProgressMessage( 'import', Date.now() - startedAt ) );
		}, STATIC_SITE_IMPORT_PROGRESS_INTERVAL_MS );
		progressTimer.unref?.();

		let result: WpCliResult;
		try {
			result = await runWpCli( site, args, {
				liveOutput: true,
				...( this.json && { liveStdout: process.stderr } ),
				onLiveOutput: () => logger.spinner.stop(),
			} );
		} finally {
			clearInterval( progressTimer );
		}

		logger.reportProgress( staticSiteImportProgressMessage( 'import', Date.now() - startedAt ) );
		const { exitCode } = result;
		const receipt = readJsonObject( receiptPath( site.path ) );
		const receiptError = staticSiteImportReceiptError( receipt );
		if ( exitCode !== 0 ) {
			throw new LoggerError(
				__( 'Static site import failed.' ),
				new Error( receiptError || wpCliFailureDetail( result ) ),
				'ssi_import'
			);
		}
		if ( receipt?.schema !== STATIC_SITE_IMPORT_RECEIPT_SCHEMA || receipt.status !== 'completed' ) {
			throw new LoggerError(
				__( 'Static site import returned an invalid terminal receipt.' ),
				new Error( receiptError || __( 'The importer did not write a receipt.' ) ),
				'ssi_import'
			);
		}
		if ( ! plan.siteTitle ) {
			await nameSiteFromImport( site );
		}
		const finalizationStartedAt = Date.now();
		logger.reportProgress( staticSiteImportProgressMessage( 'finalization', 0 ) );
		const cleanupSucceeded = await cleanupStaticSiteImporterPlugin( site, logger );
		logger.reportProgress(
			staticSiteImportProgressMessage( 'finalization', Date.now() - finalizationStartedAt )
		);
		logger.reportSuccess( __( 'Static site imported successfully' ) );
		const report = readImportReport( site.path, receipt );
		if ( this.json ) {
			console.log(
				JSON.stringify( {
					site: {
						path: site.path,
						url: getSiteUrl( site ),
						adminUsername: site.adminUsername || 'admin',
					},
					report: report ?? null,
				} )
			);
		} else if ( report ) {
			console.log( sprintf( __( 'Import report: %s' ), report.path ) );
			for ( const group of [ report.checks, report.metrics, report.handoff ] ) {
				for ( const [ name, value ] of Object.entries( group ) ) {
					console.log( name + ': ' + value );
				}
			}
		}
		this.outcome = cleanupSucceeded ? 'succeeded' : 'attempted';
	}

	/** After a failure, reports the site as kept for a rerun when the import already touched it. */
	retainSiteAfterFailure( site: ConfigSite ): boolean {
		if ( this.outcome === 'not-attempted' ) {
			return false;
		}
		reportRetainedImportedSite( site );
		return true;
	}

	/** Removes the staged import unless it is resumable: the import ran but did not finish. */
	finish(): void {
		if (
			this.outcome === 'succeeded' ||
			( this.outcome === 'not-attempted' && ! this.siteAlreadyExisted )
		) {
			fs.rmSync( path.join( this.sitePath, STATIC_SITE_IMPORT_DIR ), {
				recursive: true,
				force: true,
			} );
		}
	}
}
