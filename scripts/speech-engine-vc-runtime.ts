import fs from 'node:fs';
import path from 'node:path';
import { globSync } from 'glob';

// What transcribe.cpp's Windows libraries import from the Visual C++ runtime.
const RUNTIME_FILES = [ 'msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll' ];

/**
 * transcribe.cpp's Windows libraries need the Visual C++ runtime, which a computer may not have.
 * The Windows PHP package carries a copy beside `php.exe`, so those files go beside every copy of
 * the speech engine too: Windows looks for them in the folder of the library it loads.
 *
 * Returns the folders it copied to.
 */
export function copyVcRuntimeToSpeechEngine(
	phpPackagesRoot: string,
	nodeModulesFolders: string[]
): string[] {
	const [ runtimeFolder ] = fs.existsSync( phpPackagesRoot )
		? fs
				.readdirSync( phpPackagesRoot )
				.map( ( name ) => path.join( phpPackagesRoot, name ) )
				.filter( ( folder ) =>
					RUNTIME_FILES.every( ( file ) => fs.existsSync( path.join( folder, file ) ) )
				)
		: [];
	if ( ! runtimeFolder ) {
		throw new Error(
			`No PHP package in ${ phpPackagesRoot } has the Visual C++ runtime (${ RUNTIME_FILES.join(
				', '
			) }) the speech engine needs.`
		);
	}

	const engineFolders = nodeModulesFolders.flatMap( ( nodeModules ) =>
		globSync( '{,**/node_modules/}@transcribe-cpp/*/transcribe.dll', {
			cwd: nodeModules,
			absolute: true,
		} ).map( ( library ) => path.dirname( library ) )
	);
	// Without this a change of the engine's layout would ship it without its runtime, unnoticed.
	if ( engineFolders.length === 0 ) {
		throw new Error(
			`No speech engine (@transcribe-cpp/*/transcribe.dll) found in ${ nodeModulesFolders.join(
				', '
			) }.`
		);
	}

	for ( const folder of engineFolders ) {
		for ( const file of RUNTIME_FILES ) {
			fs.copyFileSync( path.join( runtimeFolder, file ), path.join( folder, file ) );
		}
	}
	return engineFolders;
}
