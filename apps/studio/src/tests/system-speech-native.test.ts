import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { buildSystemSpeechNative } from '../../native/build';

// The program needs macOS 26 to run.
const canRun = process.platform === 'darwin' && parseInt( os.release(), 10 ) >= 25;

it.skipIf( ! canRun )(
	'builds a program that says whether macOS has a language',
	() => {
		const directory = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-system-speech-' ) );
		try {
			const program = path.join( directory, 'system-speech' );
			buildSystemSpeechNative( process.arch, program );
			const run = ( ...args: string[] ) =>
				spawnSync( program, args, { encoding: 'utf8', input: '' } );
			// No language has this code.
			expect( run( 'status', 'zz' ).stdout.trim() ).toBe( 'unavailable' );
			expect( run( 'transcribe', 'zz' ) ).toMatchObject( { status: 1, stdout: '' } );
			expect( run( 'transcribe', 'zz' ).stderr ).toContain( 'no speech model for this language' );
		} finally {
			fs.rmSync( directory, { recursive: true, force: true } );
		}
	},
	60_000
);
