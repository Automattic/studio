import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { downloadFile } from '@studio/common/lib/download-file';
import { isExperimentalFeatureEnabled } from '@studio/common/lib/experimental-features';
import {
	VOICE_INPUT_MAX_SAMPLES,
	type VoiceInputStatus,
} from '@studio/common/lib/voice-input-format';
import { getConfigDirectory } from '@studio/common/lib/well-known-paths';
import type { TranscribeModel } from 'transcribe-cpp';

/**
 * Voice input: speech from the microphone, written into the composer by a speech model that runs on
 * this computer (transcribe.cpp). The audio never leaves it. An experimental feature
 * (`experimental-features-list.ts`); the model is downloaded the first time it is used.
 */

// Whisper base, Apache-2.0: 99 languages in 85 MB.
const MODEL = {
	file: 'whisper-base-Q8_0.gguf',
	url: 'https://huggingface.co/handy-computer/whisper-base-gguf/resolve/main/whisper-base-Q8_0.gguf',
	bytes: 84_962_880,
	sha256: '81c069428bc8a24551a8169cf31cf09bcfd9d4cf50389ae281323c9aa9648c81',
};

// A loaded model holds memory, so it goes once dictation has been quiet for this long.
const UNLOAD_AFTER_MS = 5 * 60_000;

export function isVoiceInputEnabled(): boolean {
	return isExperimentalFeatureEnabled( 'voiceInput' );
}

function getModelPath(): string {
	return path.join( getConfigDirectory(), 'voice-input', MODEL.file );
}

async function isModelDownloaded(): Promise< boolean > {
	const stats = await fs.promises.stat( getModelPath() ).catch( () => undefined );
	return stats?.size === MODEL.bytes;
}

let preparing: Promise< void > | undefined;
// Set while the model downloads.
let downloadedBytes: number | undefined;

export async function getVoiceInputStatus(): Promise< VoiceInputStatus > {
	if ( downloadedBytes !== undefined ) {
		return { model: 'downloading', downloadedBytes, totalBytes: MODEL.bytes };
	}
	return ( await isModelDownloaded() )
		? { model: 'ready' }
		: { model: 'missing', totalBytes: MODEL.bytes };
}

async function sha256( file: string ): Promise< string > {
	const hash = crypto.createHash( 'sha256' );
	for await ( const chunk of fs.createReadStream( file ) ) {
		hash.update( chunk );
	}
	return hash.digest( 'hex' );
}

async function downloadModel(): Promise< void > {
	const modelPath = getModelPath();
	// Another Studio app may be downloading too: each writes its own file, and the rename is atomic.
	const partial = `${ modelPath }.${ process.pid }.download`;
	downloadedBytes = 0;
	try {
		await downloadFile( MODEL.url, partial, ( downloaded ) => {
			downloadedBytes = downloaded;
		} );
		if ( ( await sha256( partial ) ) !== MODEL.sha256 ) {
			throw new Error( 'The speech model download is damaged.' );
		}
		await fs.promises.rename( partial, modelPath );
	} finally {
		downloadedBytes = undefined;
		await fs.promises.rm( partial, { force: true } );
	}
}

/** Downloads the speech model unless it is here already. Calls made meanwhile share the download. */
export async function prepareVoiceInput(): Promise< void > {
	if ( ! isVoiceInputEnabled() ) {
		throw new Error( 'Voice input is not available.' );
	}
	preparing ??= isModelDownloaded()
		.then( ( downloaded ) => ( downloaded ? undefined : downloadModel() ) )
		.finally( () => {
			preparing = undefined;
		} );
	await preparing;
}

let loaded: Promise< TranscribeModel > | undefined;
let running = 0;
let unloadTimer: NodeJS.Timeout | undefined;

const ENGINE_LIBRARY =
	process.platform === 'darwin'
		? 'libtranscribe.dylib'
		: process.platform === 'win32'
		? 'transcribe.dll'
		: 'libtranscribe.so';

// The packaged Desktop app keeps the engine's libraries beside its archive, because the system
// can't load one from inside it. The engine looks inside, so it is told where they are.
function useUnpackedLibrary( directory: string ) {
	const archive = `${ path.sep }app.asar${ path.sep }`;
	if ( directory.includes( archive ) ) {
		process.env.TRANSCRIBE_LIBRARY = path.join(
			directory.replace( archive, `${ path.sep }app.asar.unpacked${ path.sep }` ),
			ENGINE_LIBRARY
		);
	}
}

async function loadModel(): Promise< TranscribeModel > {
	clearTimeout( unloadTimer );
	loaded ??= import( 'transcribe-cpp' )
		.then( ( { TranscribeModel, artifactDir } ) => {
			useUnpackedLibrary( artifactDir() );
			return TranscribeModel.load( getModelPath() );
		} )
		.catch( ( error ) => {
			loaded = undefined;
			throw error;
		} );
	return loaded;
}

function unloadModelWhenIdle() {
	clearTimeout( unloadTimer );
	unloadTimer = setTimeout( () => {
		if ( running === 0 ) {
			void loaded?.then( ( model ) => model.dispose() );
			loaded = undefined;
		}
	}, UNLOAD_AFTER_MS );
	unloadTimer.unref();
}

/**
 * The text spoken in a recording. `language` is a hint, such as the app's language: the model
 * detects the language itself when it doesn't know the hint.
 */
export async function transcribeVoiceInput(
	samples: Float32Array,
	{ language }: { language?: string } = {}
): Promise< string > {
	if ( samples.length > VOICE_INPUT_MAX_SAMPLES ) {
		throw new Error( 'The recording is too long.' );
	}
	await prepareVoiceInput();
	running++;
	try {
		const model = await loadModel();
		const hint = language?.toLowerCase().split( /[-_]/ )[ 0 ];
		const { text } = await model.transcribe( samples, {
			timestamps: 'none',
			...( hint && model.capabilities.languages.includes( hint ) ? { language: hint } : {} ),
		} );
		return text.trim();
	} finally {
		running--;
		unloadModelWhenIdle();
	}
}
