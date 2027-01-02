/**
 * Builds the zip that testers upload in wp-admin.
 */

import path from 'path';
import { zipFiles } from '../lib/zip-files.ts';

const PLUGIN = 'studio-host-probe';
const folder = import.meta.dirname;
const zip = path.join( folder, 'build', 'wordpress-studio-host-test.zip' );

zipFiles( zip, folder, [ `${ PLUGIN }.php`, 'host-test.css', 'host-test.js' ], PLUGIN ).then(
	() => console.log( zip ),
	( error ) => {
		console.error( 'Error:', error.message );
		process.exit( 1 );
	}
);
