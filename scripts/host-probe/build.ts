/**
 * Builds the zip to give testers: the plugin, the test as plain JavaScript, and instructions.
 */

import fs from 'fs';
import { stripTypeScriptTypes } from 'module';
import path from 'path';
import { listFiles, zipFiles } from '../lib/zip-files.ts';

const FOLDER = import.meta.dirname;
const PLUGIN = 'studio-host-probe';
const NAME = 'wordpress-studio-host-test';

async function main() {
	const build = path.join( FOLDER, 'build' );
	const contents = path.join( build, NAME );
	fs.rmSync( build, { recursive: true, force: true } );
	fs.mkdirSync( contents, { recursive: true } );

	await zipFiles( path.join( contents, `${ PLUGIN }.zip` ), FOLDER, [ `${ PLUGIN }.php` ], PLUGIN );
	fs.writeFileSync(
		path.join( contents, 'host-test.mjs' ),
		stripTypeScriptTypes( fs.readFileSync( path.join( FOLDER, 'index.ts' ), 'utf8' ) )
	);
	fs.copyFileSync(
		path.join( FOLDER, 'instructions.txt' ),
		path.join( contents, 'instructions.txt' )
	);

	const zip = path.join( build, `${ NAME }.zip` );
	await zipFiles( zip, contents, listFiles( contents ), NAME );
	console.log( zip );
}

main().catch( ( error ) => {
	console.error( 'Error:', error.message );
	process.exit( 1 );
} );
