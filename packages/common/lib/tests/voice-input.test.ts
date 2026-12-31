import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	rmSync,
	truncateSync,
	writeFileSync,
} from 'node:fs';
import { writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { TranscribeModel, artifactDir } from 'transcribe-cpp';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CONFIG_VERSION } from '@studio/common/lib/config/schema';
import { downloadFile } from '@studio/common/lib/download-file';
import {
	VOICE_INPUT_MAX_SAMPLES,
	VOICE_INPUT_SAMPLE_RATE,
} from '@studio/common/lib/voice-input-format';

vi.mock( '@studio/common/lib/download-file', () => ( { downloadFile: vi.fn() } ) );
vi.mock( 'transcribe-cpp', () => ( {
	TranscribeModel: { load: vi.fn() },
	artifactDir: vi.fn(),
} ) );

const MODEL_BYTES = 84_962_880;
const PARAKEET_BYTES = 485_425_504;
const PARAKEET_FILE = 'parakeet-tdt-0.6b-v3-Q4_K_M.gguf';

let configDirectory: string;
// The module keeps the download and the loaded model, so each test imports a fresh copy.
let voiceInput: typeof import('@studio/common/lib/voice-input');

const modelDirectory = () => path.join( configDirectory, 'voice-input' );

function setPlatform( platform: NodeJS.Platform, arch: NodeJS.Architecture ) {
	vi.spyOn( process, 'platform', 'get' ).mockReturnValue( platform );
	vi.spyOn( process, 'arch', 'get' ).mockReturnValue( arch );
}

// A file of the model's size, with nothing in it.
function placeModel( name = 'whisper-base-Q8_0.gguf', bytes = MODEL_BYTES ) {
	const file = path.join( modelDirectory(), name );
	mkdirSync( modelDirectory(), { recursive: true } );
	writeFileSync( file, '' );
	truncateSync( file, bytes );
}

function chooseModel( speechModel: string, locale?: string ) {
	writeFileSync(
		path.join( configDirectory, 'config.json' ),
		JSON.stringify( { version: CONFIG_VERSION, preferences: { speechModel, locale } } )
	);
}

function fakeModel( text = ' Hello from the microphone. ' ) {
	const model = {
		capabilities: { languages: [ 'en', 'fr' ] },
		transcribe: vi.fn( async () => ( { text } ) ),
		dispose: vi.fn(),
	};
	vi.mocked( TranscribeModel.load ).mockResolvedValue( model as never );
	return model;
}

beforeEach( async () => {
	configDirectory = mkdtempSync( path.join( os.tmpdir(), 'studio-voice-input-' ) );
	vi.stubEnv( 'DEV_CONFIG_DIR', configDirectory );
	vi.stubEnv( 'STUDIO_VOICE_INPUT', '1' );
	setPlatform( 'darwin', 'arm64' );
	vi.resetModules();
	vi.stubEnv( 'TRANSCRIBE_LIBRARY', undefined );
	vi.mocked( artifactDir ).mockReset().mockReturnValue( '/app/node_modules/@transcribe-cpp/host' );
	voiceInput = await import( '@studio/common/lib/voice-input' );
} );

afterEach( () => {
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.mocked( downloadFile ).mockReset();
	vi.mocked( TranscribeModel.load ).mockReset();
	vi.unstubAllEnvs();
	rmSync( configDirectory, { recursive: true, force: true } );
} );

it( 'is on only with the experimental feature, on a computer the engine supports', () => {
	expect( voiceInput.isVoiceInputEnabled() ).toBe( true );

	setPlatform( 'win32', 'arm64' );
	expect( voiceInput.isVoiceInputEnabled() ).toBe( false );

	setPlatform( 'linux', 'x64' );
	expect( voiceInput.isVoiceInputEnabled() ).toBe( true );
	vi.stubEnv( 'STUDIO_VOICE_INPUT', undefined );
	expect( voiceInput.isVoiceInputEnabled() ).toBe( false );
} );

it( 'reports the download while it runs, and refuses a damaged one', async () => {
	expect( await voiceInput.getVoiceInputStatus() ).toEqual( {
		model: 'missing',
		totalBytes: MODEL_BYTES,
	} );

	let finish = () => {};
	vi.mocked( downloadFile ).mockImplementation( async ( _url, destination, onProgress ) => {
		mkdirSync( path.dirname( destination ), { recursive: true } );
		await writeFile( destination, 'not the model' );
		onProgress?.( 1000, MODEL_BYTES );
		await new Promise< void >( ( resolve ) => ( finish = resolve ) );
	} );

	const first = voiceInput.prepareVoiceInput();
	const second = voiceInput.prepareVoiceInput();
	await vi.waitFor( async () =>
		expect( await voiceInput.getVoiceInputStatus() ).toEqual( {
			model: 'downloading',
			downloadedBytes: 1000,
			totalBytes: MODEL_BYTES,
		} )
	);
	finish();

	await expect( first ).rejects.toThrow( 'damaged' );
	await expect( second ).rejects.toThrow( 'damaged' );
	expect( downloadFile ).toHaveBeenCalledTimes( 1 );
	expect( readdirSync( modelDirectory() ) ).toEqual( [] );
	expect( await voiceInput.getVoiceInputStatus() ).toEqual( {
		model: 'missing',
		totalBytes: MODEL_BYTES,
	} );
} );

it( 'does not download a model it has', async () => {
	placeModel();
	expect( await voiceInput.getVoiceInputStatus() ).toEqual( { model: 'ready' } );
	await voiceInput.prepareVoiceInput();
	expect( downloadFile ).not.toHaveBeenCalled();
} );

it( 'prepares the chosen model, or the one asked for', async () => {
	placeModel();
	chooseModel( 'parakeet-v3' );
	const missing = { model: 'missing', totalBytes: PARAKEET_BYTES };
	expect( await voiceInput.getVoiceInputStatus() ).toEqual( missing );
	expect( await voiceInput.getVoiceInputStatus( 'whisper-base' ) ).toEqual( { model: 'ready' } );

	vi.mocked( downloadFile ).mockRejectedValue( new Error( 'offline' ) );
	await voiceInput.prepareVoiceInput( 'whisper-base' );
	expect( downloadFile ).not.toHaveBeenCalled();
	await expect( voiceInput.prepareVoiceInput() ).rejects.toThrow( 'offline' );
	expect( vi.mocked( downloadFile ).mock.calls[ 0 ][ 0 ] ).toContain( PARAKEET_FILE );
	expect( await voiceInput.getVoiceInputStatus() ).toEqual( missing );
} );

it( 'changes the model between recordings, and lets one that runs end first', async () => {
	placeModel();
	placeModel( PARAKEET_FILE, PARAKEET_BYTES );
	const samples = new Float32Array( VOICE_INPUT_SAMPLE_RATE );
	const whisper = fakeModel();
	let finish = () => {};
	whisper.transcribe.mockImplementationOnce( async () => {
		await new Promise< void >( ( resolve ) => ( finish = resolve ) );
		return { text: 'from Whisper' };
	} );
	const first = voiceInput.transcribeVoiceInput( samples );
	await vi.waitFor( () => expect( whisper.transcribe ).toHaveBeenCalled() );

	chooseModel( 'parakeet-v3' );
	const parakeet = fakeModel( 'from Parakeet' );
	expect( await voiceInput.transcribeVoiceInput( samples ) ).toBe( 'from Parakeet' );
	expect( TranscribeModel.load ).toHaveBeenLastCalledWith(
		path.join( modelDirectory(), PARAKEET_FILE )
	);
	expect( whisper.dispose ).not.toHaveBeenCalled();

	finish();
	expect( await first ).toBe( 'from Whisper' );
	await vi.waitFor( () => expect( whisper.dispose ).toHaveBeenCalledTimes( 1 ) );
	expect( parakeet.dispose ).not.toHaveBeenCalled();
} );

// Stands in for the macOS program: it knows French only, and prints how much audio it got.
function placeSystemSpeech() {
	const program = path.join( configDirectory, 'system-speech' );
	writeFileSync(
		program,
		`#!/bin/sh
[ "$2" = fr ] || [ "$1" != status ] || { echo unavailable; exit; }
[ "$2" = fr ] || { echo "no model for $2" >&2; exit 1; }
case "$1" in
	status) echo ready ;;
	transcribe) echo "heard $( wc -c | tr -d ' ' ) bytes" ;;
esac
`,
		{ mode: 0o755 }
	);
	vi.stubEnv( 'STUDIO_SYSTEM_SPEECH', program );
	vi.spyOn( os, 'release' ).mockReturnValue( '25.0.0' );
}

it.skipIf( process.platform === 'win32' )(
	'uses the model of macOS, in the language of the app',
	async () => {
		placeSystemSpeech();
		chooseModel( 'system', 'fr' );
		const samples = new Float32Array( VOICE_INPUT_SAMPLE_RATE );
		expect( await voiceInput.getVoiceInputStatus() ).toEqual( { model: 'ready' } );
		expect( await voiceInput.transcribeVoiceInput( samples ) ).toBe( 'heard 64000 bytes' );
		expect( TranscribeModel.load ).not.toHaveBeenCalled();
		expect( downloadFile ).not.toHaveBeenCalled();

		chooseModel( 'system', 'ar' );
		expect( await voiceInput.getVoiceInputStatus() ).toEqual( { model: 'unavailable' } );
		await expect( voiceInput.transcribeVoiceInput( samples ) ).rejects.toThrow( 'no model for ar' );
	}
);

it( 'uses the default model where macOS has none', async () => {
	chooseModel( 'system' );
	vi.stubEnv( 'STUDIO_SYSTEM_SPEECH', undefined );
	expect( voiceInput.getSpeechModel() ).toBe( 'whisper-base' );
	expect( await voiceInput.getVoiceInputStatus( 'system' ) ).toEqual( { model: 'unavailable' } );

	placeSystemSpeech();
	expect( voiceInput.getSpeechModel() ).toBe( 'system' );
	vi.spyOn( os, 'release' ).mockReturnValue( '24.6.0' );
	expect( voiceInput.getSpeechModel() ).toBe( 'whisper-base' );
} );

it( 'refuses to prepare where voice input is off', async () => {
	vi.stubEnv( 'STUDIO_VOICE_INPUT', undefined );
	await expect( voiceInput.prepareVoiceInput() ).rejects.toThrow( 'not available' );
	expect( downloadFile ).not.toHaveBeenCalled();
} );

it( 'returns the text of a recording, with the language hint the model knows', async () => {
	placeModel();
	const model = fakeModel();
	const samples = new Float32Array( VOICE_INPUT_SAMPLE_RATE );

	expect( await voiceInput.transcribeVoiceInput( samples, { language: 'fr_FR' } ) ).toBe(
		'Hello from the microphone.'
	);
	expect( model.transcribe ).toHaveBeenLastCalledWith( samples, {
		timestamps: 'none',
		language: 'fr',
	} );

	await voiceInput.transcribeVoiceInput( samples, { language: 'tlh' } );
	expect( model.transcribe ).toHaveBeenLastCalledWith( samples, { timestamps: 'none' } );
	expect( TranscribeModel.load ).toHaveBeenCalledTimes( 1 );
	expect( TranscribeModel.load ).toHaveBeenCalledWith(
		path.join( modelDirectory(), 'whisper-base-Q8_0.gguf' )
	);
} );

it( 'refuses a recording longer than the limit', async () => {
	placeModel();
	fakeModel();
	await expect(
		voiceInput.transcribeVoiceInput( new Float32Array( VOICE_INPUT_MAX_SAMPLES + 1 ) )
	).rejects.toThrow( 'too long' );
	expect( TranscribeModel.load ).not.toHaveBeenCalled();
} );

it( 'unloads the model after dictation has been quiet, and loads it again when needed', async () => {
	placeModel();
	const model = fakeModel();
	vi.useFakeTimers();
	const samples = new Float32Array( VOICE_INPUT_SAMPLE_RATE );

	await voiceInput.transcribeVoiceInput( samples );
	await vi.advanceTimersByTimeAsync( 4 * 60_000 );
	expect( model.dispose ).not.toHaveBeenCalled();

	await vi.advanceTimersByTimeAsync( 2 * 60_000 );
	expect( model.dispose ).toHaveBeenCalledTimes( 1 );

	await voiceInput.transcribeVoiceInput( samples );
	expect( TranscribeModel.load ).toHaveBeenCalledTimes( 2 );
	expect( existsSync( modelDirectory() ) ).toBe( true );
} );

it( 'points the engine at its libraries beside the archive of a packaged app', async () => {
	placeModel();
	fakeModel();
	const samples = new Float32Array( VOICE_INPUT_SAMPLE_RATE );
	const packed = path.join(
		path.sep,
		'Studio',
		'app.asar',
		'node_modules',
		'@transcribe-cpp',
		'host'
	);
	vi.mocked( artifactDir ).mockReturnValue( packed );
	let libraryAtLoad: string | undefined;
	vi.mocked( TranscribeModel.load ).mockImplementationOnce( async () => {
		libraryAtLoad = process.env.TRANSCRIBE_LIBRARY;
		return fakeModel() as never;
	} );

	await voiceInput.transcribeVoiceInput( samples );

	expect( libraryAtLoad ).toBe(
		path.join(
			path.sep,
			'Studio',
			'app.asar.unpacked',
			'node_modules',
			'@transcribe-cpp',
			'host',
			'libtranscribe.dylib'
		)
	);
} );

it( 'leaves the engine to find its libraries outside an archive', async () => {
	placeModel();
	fakeModel();
	await voiceInput.transcribeVoiceInput( new Float32Array( VOICE_INPUT_SAMPLE_RATE ) );
	expect( process.env.TRANSCRIBE_LIBRARY ).toBeUndefined();
} );
