import { spawn } from 'node:child_process';
import fs from 'node:fs';
import readline from 'node:readline';
import { ensurePlaywrightChromiumInstalled } from '@studio/agent/node';
import { z } from 'zod';
import { installCaptureCli, type CaptureCli } from 'cli/lib/import-runtime';

// The result `data-liberation <url> --json` prints on stdout (Data Liberation's docs/runtime-api.md).
const captureResultSchema = z.object( {
	outputDir: z.string(),
	websiteDir: z.string(),
	entrypointCaptured: z.boolean(),
	missingRoutes: z.array( z.object( { url: z.string(), reason: z.string().optional() } ) ),
	routesDiscovered: z.number(),
} );

type LiberateWebsiteOptions = {
	onProgress?: ( message: string ) => void;
	loadCli?: () => Promise< CaptureCli >;
};

export type LiberatedWebsite = {
	/** The capture root Data Liberation wrote, which Static Site Importer imports. */
	captureRoot: string;
	routesDiscovered: number;
	/** Routes the capture could not include; the site is imported without them. */
	missingRoutes: Array< { url: string; reason?: string } >;
	/** Builds the command that compares a site at `siteUrl` against the original, route by route. */
	compareCommand: ( siteUrl: string ) => string;
};

// The CLI drives a real browser through Studio's Playwright, so Chromium is provisioned first.
async function installCliWithBrowser(): Promise< CaptureCli > {
	const { chromium } = await import( 'playwright' );
	const browserProblem = await ensurePlaywrightChromiumInstalled( chromium );
	if ( browserProblem ) {
		throw new Error( browserProblem );
	}
	return installCaptureCli();
}

function parseJsonObject( line: string ): Record< string, unknown > | undefined {
	try {
		const value: unknown = JSON.parse( line );
		return value && typeof value === 'object' && ! Array.isArray( value )
			? ( value as Record< string, unknown > )
			: undefined;
	} catch {
		return undefined;
	}
}

function progressMessage( event: Record< string, unknown > ): string {
	return event.phase === 'capturing' && event.total
		? `[liberate] ${ event.current ?? 0 }/${ event.total } ${ event.url ?? '' }`.trim()
		: `[liberate] ${ event.phase }`;
}

function captureFailure( error: Record< string, unknown > | undefined, stderr: string[] ): Error {
	const evidence = error?.evidence as { sourceUrl?: unknown } | undefined;
	if ( error?.code === 'entrypoint_not_captured' ) {
		return new Error(
			`Data Liberation could not capture the entry route ${ evidence?.sourceUrl ?? '' }`.trim()
		);
	}
	if ( typeof error?.error === 'string' ) {
		return new Error( error.error );
	}
	return new Error( stderr.slice( -5 ).join( '\n' ) || 'Data Liberation failed.' );
}

/**
 * Capture `url` with the newest Data Liberation release CLI into `<outputBase>/<hostname>`.
 * Data Liberation decides whether the capture is importable: a capture without its entry route
 * fails, and one that dropped other routes is returned with them listed.
 */
export async function liberateWebsite(
	url: string,
	outputBase: string,
	options: LiberateWebsiteOptions = {}
): Promise< LiberatedWebsite > {
	const parsed = new URL( url );
	if ( ! [ 'http:', 'https:' ].includes( parsed.protocol ) ) {
		throw new Error( 'Source URLs must use HTTP or HTTPS.' );
	}

	const cli = await ( options.loadCli ?? installCliWithBrowser )();
	fs.mkdirSync( outputBase, { recursive: true } );
	options.onProgress?.( `Data Liberation ${ cli.version }` );
	// The compare reference is only needed when the user runs compare, which freezes it then;
	// deferring it keeps it off the import path.
	const child = spawn(
		process.execPath,
		[
			cli.bin,
			parsed.href,
			'--output',
			outputBase,
			'--defer-reference',
			'--json',
			'--progress=json',
		],
		{ stdio: [ 'ignore', 'pipe', 'pipe' ], windowsHide: true }
	);
	let stdout = '';
	child.stdout.setEncoding( 'utf8' ).on( 'data', ( chunk: string ) => ( stdout += chunk ) );
	const stderr: string[] = [];
	let lastError: Record< string, unknown > | undefined;
	readline.createInterface( { input: child.stderr } ).on( 'line', ( line ) => {
		const event = parseJsonObject( line.trim() );
		if ( typeof event?.phase === 'string' ) {
			options.onProgress?.( progressMessage( event ) );
		} else if ( event && 'error' in event ) {
			lastError = event;
		} else if ( line.trim() ) {
			stderr.push( line );
		}
	} );
	const exitCode = await new Promise< number | null >( ( resolve, reject ) => {
		child.on( 'error', reject );
		child.on( 'close', resolve );
	} );
	if ( exitCode !== 0 ) {
		throw captureFailure( lastError, stderr );
	}

	const result = captureResultSchema.safeParse( parseJsonObject( stdout.trim() ) );
	if ( ! result.success ) {
		throw new Error( 'Data Liberation did not return a capture result.' );
	}
	if ( ! result.data.entrypointCaptured ) {
		throw new Error( `Data Liberation could not capture the entry route ${ parsed.href }` );
	}
	const { outputDir, missingRoutes, routesDiscovered } = result.data;
	return {
		captureRoot: outputDir,
		routesDiscovered,
		missingRoutes,
		compareCommand: ( siteUrl ) =>
			`npx --yes --package=${ cli.packageUrl } data-liberation compare ${ JSON.stringify(
				outputDir
			) } --candidate ${ siteUrl }`,
	};
}
