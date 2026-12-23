import { z } from 'zod';
import { parseJsonFromPhpOutput } from '@studio/common/lib/php-output-parser';
import type { ExecuteCliCommand } from '@studio/common/lib/cli-process';

// A site's active theme, read on demand through WP-CLI without starting its server.

const themeDetailsSchema = z.object( {
	name: z.string().catch( '' ),
	path: z.string(),
	slug: z.string(),
	isBlockTheme: z.boolean(),
	supportsWidgets: z.boolean(),
	supportsMenus: z.boolean(),
} );

export type ThemeDetails = z.infer< typeof themeDetailsSchema >;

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
	command: string
): Promise< unknown > {
	return parseJsonFromPhpOutput( await captureWpCli( execute, sitePath, [ 'studio', command ] ) );
}

export async function readThemeDetails(
	execute: ExecuteCliCommand,
	sitePath: string
): Promise< ThemeDetails > {
	return themeDetailsSchema.parse(
		await runStudioWpCommand( execute, sitePath, 'get-theme-details' )
	);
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
