import fs from 'fs';
import { getWpOrgPackageZip } from 'cli/lib/dependency-management/wporg-packages';
import { findWpOrgPackages } from 'cli/lib/native-php/blueprint-preinstall';
import { StudioArgv } from 'cli/types';

/**
 * Downloads the WordPress.org plugins and themes a Blueprint installs, so that a site created
 * from it soon after finds them on disk. Whatever fails here is left for the site creation to
 * download, so this never fails.
 */
export async function runCommand( blueprintPath: string ): Promise< void > {
	let contents: unknown;
	try {
		contents = JSON.parse( await fs.promises.readFile( blueprintPath, 'utf8' ) );
	} catch {
		return;
	}
	if ( ! contents || typeof contents !== 'object' ) {
		return;
	}
	await Promise.allSettled(
		findWpOrgPackages( contents as Record< string, unknown > ).map( ( { kind, slug } ) =>
			getWpOrgPackageZip( kind, slug )
		)
	);
}

export const registerCommand = ( yargs: StudioArgv ) => {
	return yargs.command( {
		command: 'prefetch <blueprint>',
		// Run by the Studio apps when the user picks a Blueprint.
		describe: false,
		builder: ( yargs ) => {
			return yargs.positional( 'blueprint', { type: 'string', demandOption: true } );
		},
		handler: async ( argv ) => {
			await runCommand( argv.blueprint );
		},
	} );
};
