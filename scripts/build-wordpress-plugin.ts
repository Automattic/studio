#!/usr/bin/env -S node --experimental-strip-types
/**
 * Builds the WordPress plugin that shows a site in WordPress Studio (`apps/wordpress-plugin`), as
 * WordPress.org takes it: its PHP and readme, and the bridge script the local mu-plugin prints too,
 * unminified, since WordPress.org asks for readable code. WordPress Studio installs the same files over
 * SSH (`packages/common/sites/live-preview.ts`).
 *
 * Output: standalone-bundles/studio-live-preview-<version>.zip
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { PREVIEW_SHORTCUTS_SCRIPT } from '../packages/common/lib/preview-shortcuts-script.ts';
import { listFiles, zipFiles } from './lib/zip-files.ts';

const SLUG = 'studio-live-preview';

async function main() {
	const source = path.join( import.meta.dirname, '..', 'apps', 'wordpress-plugin' );
	const plugin = fs.readFileSync( path.join( source, `${ SLUG }.php` ), 'utf8' );
	const version = /^[\s*]*Version:\s*(\S+)/m.exec( plugin )?.[ 1 ];
	const readme = fs.readFileSync( path.join( source, 'readme.txt' ), 'utf8' );
	if ( ! version || ! readme.includes( `Stable tag: ${ version }` ) ) {
		throw new Error( `The plugin's version (${ version }) and its readme's stable tag differ.` );
	}

	const staging = fs.mkdtempSync( path.join( os.tmpdir(), `${ SLUG }-` ) );
	try {
		fs.cpSync( source, staging, { recursive: true } );
		fs.mkdirSync( path.join( staging, 'js' ) );
		fs.writeFileSync( path.join( staging, 'js', 'bridge.js' ), PREVIEW_SHORTCUTS_SCRIPT );
		const zip = path.join(
			import.meta.dirname,
			'..',
			'standalone-bundles',
			`${ SLUG }-${ version }.zip`
		);
		await zipFiles( zip, staging, listFiles( staging ), SLUG );
		console.log( zip );
	} finally {
		fs.rmSync( staging, { recursive: true, force: true } );
	}
}

main().catch( ( error ) => {
	console.error( 'Error:', error.message );
	process.exit( 1 );
} );
