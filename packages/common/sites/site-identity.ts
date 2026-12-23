import { z } from 'zod';
import { parseJsonFromPhpOutput } from '@studio/common/lib/php-output-parser';
import { queryRunningSite } from './running-site';
import type { ExecuteCliCommand } from '@studio/common/lib/cli-process';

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
	command: string
): Promise< unknown > {
	return parseJsonFromPhpOutput( await captureWpCli( execute, sitePath, [ 'studio', command ] ) );
}

export async function readActiveThemeSlug(
	execute: ExecuteCliCommand,
	site: SiteLocation
): Promise< string | undefined > {
	try {
		return z.string().parse( await queryRunningSite( site.port, 'get_active_theme' ) );
	} catch {
		try {
			return z
				.object( { slug: z.string() } )
				.parse( await runStudioWpCommand( execute, site.path, 'get-theme-details' ) ).slug;
		} catch {
			return undefined;
		}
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
