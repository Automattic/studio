import { downloadServerFiles } from './lib/server-files.ts';

void downloadServerFiles().catch( ( error ) => {
	console.error( error );
	process.exitCode = 1;
} );
