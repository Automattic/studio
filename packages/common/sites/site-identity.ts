import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { parseJsonFromPhpOutput } from '@studio/common/lib/php-output-parser';
import { queryRunningSite } from './running-site';
import type { ExecuteCliCommand } from '@studio/common/lib/cli-process';
import type { SiteStyles, ThemeStyles } from '@studio/common/sites/site-design';

// A site's theme, read from its running server, or through WP-CLI when that can't answer.

type SiteLocation = { path: string; port: number };

export function captureWpCli(
	execute: ExecuteCliCommand,
	sitePath: string,
	args: string[]
): Promise< string > {
	return new Promise( ( resolve, reject ) => {
		const [ emitter ] = execute( [ 'wp', '--path', sitePath, ...args ], { output: 'capture' } );
		emitter.on( 'success', ( { result } ) => resolve( result.stdout ) );
		emitter.on( 'failure', ( { error } ) => reject( error ) );
		emitter.on( 'error', ( { error } ) => reject( error ) );
	} );
}

async function runStudioWpCommand(
	execute: ExecuteCliCommand,
	sitePath: string,
	command: string,
	args: string[] = []
): Promise< unknown > {
	return parseJsonFromPhpOutput(
		await captureWpCli( execute, sitePath, [ 'studio', command, ...args ] )
	);
}

const themeStylesSchema = z.object( {
	slug: z.string(),
	saved: z.record( z.string(), z.unknown() ).nullable(),
} );

export async function readThemeStyles(
	execute: ExecuteCliCommand,
	site: SiteLocation
): Promise< ThemeStyles > {
	try {
		return themeStylesSchema.parse( await queryRunningSite( site.port, 'get_theme_styles' ) );
	} catch {
		return themeStylesSchema.parse(
			await runStudioWpCommand( execute, site.path, 'get-theme-styles' )
		);
	}
}

const globalStylesSchema = z
	.object( {
		settings: z.record( z.string(), z.unknown() ),
		styles: z.record( z.string(), z.unknown() ),
	} )
	.nullable();

export async function readGlobalStyles(
	execute: ExecuteCliCommand,
	site: SiteLocation
): Promise< Record< string, unknown > | null > {
	try {
		return globalStylesSchema.parse( await queryRunningSite( site.port, 'get_global_styles' ) );
	} catch {
		return globalStylesSchema.parse(
			await runStudioWpCommand( execute, site.path, 'get-global-styles' )
		);
	}
}

async function writeSavedGlobalStyles(
	execute: ExecuteCliCommand,
	sitePath: string,
	styles: Record< string, unknown >
): Promise< void > {
	const dir = await mkdtemp( path.join( os.tmpdir(), 'studio-styles-' ) );
	const file = path.join( dir, 'styles.json' );
	try {
		await writeFile( file, JSON.stringify( styles ) );
		await runStudioWpCommand( execute, sitePath, 'set-saved-global-styles', [ file ] );
	} finally {
		await rm( dir, { recursive: true, force: true } );
	}
}

export function siteStyles( execute: ExecuteCliCommand, site: SiteLocation ): SiteStyles {
	return {
		themeStyles: () => readThemeStyles( execute, site ),
		globalStyles: () => readGlobalStyles( execute, site ),
		saveStyles: ( styles ) => writeSavedGlobalStyles( execute, site.path, styles ),
	};
}
