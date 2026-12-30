import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import type { Blueprint } from '@studio/blueprints';
import type { ExecuteCliCommand } from '@studio/common/lib/cli-process';

/**
 * Starts downloading the WordPress.org plugins and themes a Blueprint installs, for the desktop
 * main process and the `studio ui` server alike. The apps call it when the user picks a
 * Blueprint, so the downloads run while the user fills in the site's details. It reports
 * nothing: the site creation downloads whatever is still missing.
 */
export function prefetchBlueprintPackages(
	execute: ExecuteCliCommand,
	blueprint: Blueprint
): void {
	const blueprintPath = path.join(
		os.tmpdir(),
		`studio-blueprint-prefetch-${ crypto.randomUUID() }.json`
	);
	fs.writeFileSync( blueprintPath, JSON.stringify( blueprint ) );
	const cleanup = () => fs.rm( blueprintPath, { force: true }, () => undefined );

	const [ emitter ] = execute( [ 'blueprint', 'prefetch', blueprintPath ], { output: 'ignore' } );
	emitter.on( 'success', cleanup );
	emitter.on( 'failure', cleanup );
	emitter.on( 'error', cleanup );
}
