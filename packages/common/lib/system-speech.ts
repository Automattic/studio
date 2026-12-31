import { execFile } from 'node:child_process';
import os from 'node:os';
import { readConfigSync } from '@studio/common/lib/config/store';

/**
 * The speech model that comes with macOS. Only the Desktop app has the program that reaches it
 * (`apps/studio/native/system-speech.swift`), and names it in `STUDIO_SYSTEM_SPEECH`.
 */

// macOS 26, the first with the model.
const FIRST_DARWIN_VERSION = 25;

const getProgram = () => process.env.STUDIO_SYSTEM_SPEECH;

export function hasSystemSpeech(): boolean {
	return (
		!! getProgram() &&
		process.platform === 'darwin' &&
		parseInt( os.release(), 10 ) >= FIRST_DARWIN_VERSION
	);
}

// The model writes one language, so it gets the app's. Without one it takes the system's.
function getLanguage(): string {
	const { locale } = readConfigSync().preferences;
	return typeof locale === 'string' ? locale : '';
}

function run(
	command: 'status' | 'install' | 'transcribe',
	input?: Uint8Array
): Promise< string > {
	return new Promise( ( resolve, reject ) => {
		const program = getProgram();
		if ( ! program || ! hasSystemSpeech() ) {
			reject( new Error( 'The system has no speech model.' ) );
			return;
		}
		const child = execFile( program, [ command, getLanguage() ], ( error, stdout, stderr ) =>
			error ? reject( new Error( stderr.trim() || error.message ) ) : resolve( stdout.trim() )
		);
		// The program can end before it has read everything; its exit code says why.
		child.stdin?.on( 'error', () => undefined );
		child.stdin?.end( input );
	} );
}

export async function getSystemSpeechStatus(): Promise< 'ready' | 'missing' | 'unavailable' > {
	const status = hasSystemSpeech() ? await run( 'status' ) : undefined;
	return status === 'ready' || status === 'missing' ? status : 'unavailable';
}

/** Has macOS download the language, unless it is there already. */
export async function installSystemSpeech(): Promise< void > {
	await run( 'install' );
}

export function transcribeWithSystemSpeech( samples: Float32Array ): Promise< string > {
	return run(
		'transcribe',
		new Uint8Array( samples.buffer, samples.byteOffset, samples.byteLength )
	);
}
