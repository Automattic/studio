import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { z } from 'zod';
import { parseJsonFromPhpOutput } from '@studio/common/lib/php-output-parser';
import type { ExecuteCliCommand } from '@studio/common/lib/cli-process';
import type { SiteStyles } from '@studio/common/sites/site-design';

function runStudioWpCommand(
	execute: ExecuteCliCommand,
	sitePath: string,
	command: string,
	args: string[] = []
): Promise< unknown > {
	return new Promise( ( resolve, reject ) => {
		const [ emitter ] = execute( [ 'wp', '--path', sitePath, 'studio', command, ...args ], {
			output: 'capture',
		} );
		// A throw in this listener would escape the promise and crash the host process.
		emitter.on( 'success', ( { result } ) => {
			try {
				resolve( parseJsonFromPhpOutput( result.stdout ) );
			} catch ( error ) {
				reject( error );
			}
		} );
		emitter.on( 'failure', ( { error } ) => reject( error ) );
		emitter.on( 'error', ( { error } ) => reject( error ) );
	} );
}

export async function readGlobalStyles(
	execute: ExecuteCliCommand,
	sitePath: string
): Promise< Record< string, unknown > | null > {
	return z
		.object( {
			settings: z.record( z.string(), z.unknown() ),
			styles: z.record( z.string(), z.unknown() ),
		} )
		.nullable()
		.parse( await runStudioWpCommand( execute, sitePath, 'get-global-styles' ) );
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

export function wpCliSiteStyles( execute: ExecuteCliCommand, sitePath: string ): SiteStyles {
	return {
		themeStyles: async () =>
			z
				.object( { slug: z.string(), saved: z.record( z.string(), z.unknown() ).nullable() } )
				.parse( await runStudioWpCommand( execute, sitePath, 'get-theme-styles' ) ),
		globalStyles: () => readGlobalStyles( execute, sitePath ),
		saveStyles: ( styles ) => writeSavedGlobalStyles( execute, sitePath, styles ),
	};
}
