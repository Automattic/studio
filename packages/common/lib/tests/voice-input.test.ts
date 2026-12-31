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

let configDirectory: string;
// The module keeps the download and the loaded model, so each test imports a fresh copy.
let voiceInput: typeof import('@studio/common/lib/voice-input');

const modelDirectory = () => path.join( configDirectory, 'voice-input' );

function setPlatform( platform: NodeJS.Platform, arch: NodeJS.Architecture ) {
	vi.spyOn( process, 'platform', 'get' ).mockReturnValue( platform );
	vi.spyOn( process, 'arch', 'get' ).mockReturnValue( arch );
}

// A file of the model's size, with nothing in it.
function placeModel() {
	const file = path.join( modelDirectory(), 'whisper-base-Q8_0.gguf' );
	mkdirSync( modelDirectory(), { recursive: true } );
	writeFileSync( file, '' );
	truncateSync( file, MODEL_BYTES );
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
