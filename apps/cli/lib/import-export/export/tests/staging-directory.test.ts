import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createStagingDirectory } from '../staging-directory';

describe( 'createStagingDirectory', () => {
	let root: string;

	beforeEach( () => {
		root = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-staging-' ) );
	} );

	afterEach( () => {
		fs.rmSync( root, { recursive: true, force: true } );
	} );

	it( 'removes what a killed export left and keeps everything else', async () => {
		const running = await createStagingDirectory( root );
		const deadPid = spawnSync( process.execPath, [ '--version' ] ).pid;
		const abandoned = running.replace( `-${ process.pid }-`, `-${ deadPid }-` );
		const otherComputer = path.join( root, `.studio-export-another-computer-${ deadPid }-abc123` );
		const unrelated = path.join( root, '.studio-export-notes' );
		for ( const directory of [ abandoned, otherComputer, unrelated ] ) {
			fs.mkdirSync( directory );
			fs.writeFileSync( path.join( directory, 'backup.zip' ), 'partial' );
		}

		const created = await createStagingDirectory( root );

		expect( fs.readdirSync( root ).sort() ).toEqual(
			[ running, otherComputer, unrelated, created ].map( ( file ) => path.basename( file ) ).sort()
		);
	} );
} );
