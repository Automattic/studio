// Builds the site every new site starts from: a fresh WordPress site, archived as a preview takes
// it, at `assets/starter.zip`. Needs the CLI built (`npm run cli:build`). Run from `apps/live`.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { archiveSiteContent } from 'cli/lib/archive';

const cli = path.resolve( '../cli/dist/cli/main.mjs' );
const work = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-starter-' ) );
const site = path.join( work, 'site' );
const out = path.resolve( 'assets/starter.zip' );
// Its own config and process manager, so the site never shows among the developer's sites.
const env = {
	...process.env,
	DEV_CONFIG_DIR: path.join( work, 'config' ),
	STUDIO_PROCESS_MANAGER_HOME: path.join( work, 'pm' ),
};

try {
	execFileSync(
		process.execPath,
		[ cli, 'site', 'create', '--path', site, '--name', 'My site', '--no-start', '--skip-browser' ],
		{ env, stdio: 'inherit' }
	);
	// Every new site gets this database: its administrator's password is one nobody has seen.
	execFileSync(
		process.execPath,
		[ cli, 'wp', '--path', site, 'user', 'update', '1', '--skip-email', '--prompt=user_pass' ],
		{
			env,
			input: `${ randomBytes( 32 ).toString( 'base64url' ) }\n`,
			stdio: [ 'pipe', 'ignore', 'inherit' ],
		}
	);
	fs.mkdirSync( path.dirname( out ), { recursive: true } );
	await archiveSiteContent( site, out, { onWpcom: true } );
	console.log( `${ out }: ${ fs.statSync( out ).size } bytes` );
} finally {
	fs.rmSync( work, { recursive: true, force: true } );
}
