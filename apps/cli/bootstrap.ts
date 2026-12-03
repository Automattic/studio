import { mkdirSync } from 'node:fs';
import module from 'node:module';
import path from 'node:path';
import { hideDirectoryOnWindows } from '@studio/common/lib/hide-dir-windows';
import { getConfigDirectory } from '@studio/common/lib/well-known-paths';

async function bootstrap() {
	if ( module.enableCompileCache && ! process.env.NODE_DISABLE_COMPILE_CACHE ) {
		try {
			const directory = getConfigDirectory();
			if ( mkdirSync( directory, { recursive: true, mode: 0o700 } ) !== undefined ) {
				await hideDirectoryOnWindows( directory );
			}
			module.enableCompileCache( path.join( directory, 'node-compile-cache' ) );
		} catch {
			// A cache that cannot be created should not prevent the CLI from running.
		}
	}

	// Load the CLI's chunks only after installing the cache.
	await import( './index' );
}

void bootstrap();
