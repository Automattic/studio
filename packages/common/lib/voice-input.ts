import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { readConfigSync } from '@studio/common/lib/config/store';
import { downloadFile } from '@studio/common/lib/download-file';
import { isExperimentalFeatureEnabled } from '@studio/common/lib/experimental-features';
import {
	getSystemSpeechStatus,
	hasSystemSpeech,
	installSystemSpeech,
	transcribeWithSystemSpeech,
} from '@studio/common/lib/system-speech';
import {
	DEFAULT_SPEECH_MODEL,
	SPEECH_MODEL_BYTES,
	SPEECH_MODEL_IDS,
	VOICE_INPUT_MAX_SAMPLES,
	type DownloadedSpeechModelId,
	type SpeechModelId,
	type VoiceInputStatus,
} from '@studio/common/lib/voice-input-format';
import { getConfigDirectory } from '@studio/common/lib/well-known-paths';
import type { TranscribeModel } from 'transcribe-cpp';

/**
 * Voice input: speech from the microphone, written into the composer by a speech model that runs on
 * this computer: transcribe.cpp runs the ones we download, `system-speech.ts` the one in macOS. The
 * audio never leaves the computer. An experimental feature (`experimental-features-list.ts`).
 */

const MODEL_FILES: Record<
	DownloadedSpeechModelId,
	{ file: string; url: string; sha256: string }
> = {
	// Apache-2.0.
	'whisper-base': {
		file: 'whisper-base-Q8_0.gguf',
		url: 'https://huggingface.co/handy-computer/whisper-base-gguf/resolve/main/whisper-base-Q8_0.gguf',
		sha256: '81c069428bc8a24551a8169cf31cf09bcfd9d4cf50389ae281323c9aa9648c81',
	},
	// CC-BY-4.0, by NVIDIA.
	'parakeet-v3': {
		file: 'parakeet-tdt-0.6b-v3-Q4_K_M.gguf',
		url: 'https://huggingface.co/handy-computer/parakeet-tdt-0.6b-v3-gguf/resolve/main/parakeet-tdt-0.6b-v3-Q4_K_M.gguf',
		sha256: 'b68557be1e3c40207fd7c4bd9d63f1d3316b963f15325bfb0cc16a8bb0ffd181',
	},
};

// A loaded model holds memory, so it goes once dictation has been quiet for this long.
const UNLOAD_AFTER_MS = 5 * 60_000;

export function isVoiceInputEnabled(): boolean {
	return isExperimentalFeatureEnabled( 'voiceInput' );
}

/** The speech model chosen in Settings, or the default where this host doesn't have it. */
export function getSpeechModel(): SpeechModelId {
	const { speechModel } = readConfigSync().preferences;
	const chosen = SPEECH_MODEL_IDS.find( ( id ) => id === speechModel );
	return chosen && ( chosen !== 'system' || hasSystemSpeech() ) ? chosen : DEFAULT_SPEECH_MODEL;
}

function getModelPath( id: DownloadedSpeechModelId ): string {
	return path.join( getConfigDirectory(), 'voice-input', MODEL_FILES[ id ].file );
}

async function isModelDownloaded( id: DownloadedSpeechModelId ): Promise< boolean > {
	const stats = await fs.promises.stat( getModelPath( id ) ).catch( () => undefined );
	return stats?.size === SPEECH_MODEL_BYTES[ id ];
}

const preparing = new Map< SpeechModelId, Promise< void > >();
// Has the models that download now.
const downloadedBytes = new Map< DownloadedSpeechModelId, number >();

export async function getVoiceInputStatus( id = getSpeechModel() ): Promise< VoiceInputStatus > {
	if ( id === 'system' ) {
		return { model: await getSystemSpeechStatus() };
	}
	const totalBytes = SPEECH_MODEL_BYTES[ id ];
	const downloaded = downloadedBytes.get( id );
	if ( downloaded !== undefined ) {
		return { model: 'downloading', downloadedBytes: downloaded, totalBytes };
	}
	return ( await isModelDownloaded( id ) ) ? { model: 'ready' } : { model: 'missing', totalBytes };
}

async function sha256( file: string ): Promise< string > {
	const hash = crypto.createHash( 'sha256' );
	for await ( const chunk of fs.createReadStream( file ) ) {
		hash.update( chunk );
	}
	return hash.digest( 'hex' );
}

async function downloadModel( id: DownloadedSpeechModelId ): Promise< void > {
	const modelPath = getModelPath( id );
	// Another Studio app may be downloading too: each writes its own file, and the rename is atomic.
	const partial = `${ modelPath }.${ process.pid }.download`;
	downloadedBytes.set( id, 0 );
	try {
		await downloadFile( MODEL_FILES[ id ].url, partial, ( downloaded ) => {
			downloadedBytes.set( id, downloaded );
		} );
		if ( ( await sha256( partial ) ) !== MODEL_FILES[ id ].sha256 ) {
			throw new Error( 'The speech model download is damaged.' );
		}
		await fs.promises.rename( partial, modelPath );
	} finally {
		downloadedBytes.delete( id );
		await fs.promises.rm( partial, { force: true } );
	}
}

async function downloadMissingModel( id: DownloadedSpeechModelId ): Promise< void > {
	if ( ! ( await isModelDownloaded( id ) ) ) {
		await downloadModel( id );
	}
}

/** Downloads a speech model unless it is here already. Calls made meanwhile share the download. */
export async function prepareVoiceInput( id = getSpeechModel() ): Promise< void > {
	if ( ! isVoiceInputEnabled() ) {
		throw new Error( 'Voice input is not available.' );
	}
	let preparation = preparing.get( id );
	if ( ! preparation ) {
		preparation = ( id === 'system' ? installSystemSpeech() : downloadMissingModel( id ) ).finally(
			() => preparing.delete( id )
		);
		preparing.set( id, preparation );
	}
	await preparation;
}

type LoadedModel = {
	id: DownloadedSpeechModelId;
	model: Promise< TranscribeModel >;
	running: number;
};

let loaded: LoadedModel | undefined;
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

function loadModel( id: DownloadedSpeechModelId ): LoadedModel {
	clearTimeout( unloadTimer );
	if ( loaded?.id === id ) {
		return loaded;
	}
	const previous = loaded;
	const next: LoadedModel = {
		id,
		running: 0,
		model: import( 'transcribe-cpp' ).then( ( { TranscribeModel, artifactDir } ) => {
			useUnpackedLibrary( artifactDir() );
			return TranscribeModel.load( getModelPath( id ) );
		} ),
	};
	next.model.catch( () => {
		if ( loaded === next ) {
			loaded = undefined;
		}
	} );
	loaded = next;
	if ( previous ) {
		releaseModel( previous );
	}
	return next;
}

function disposeModel( { model }: LoadedModel ) {
	void model.then( ( instance ) => instance.dispose() ).catch( () => undefined );
}

// The model in use stays in memory for a while; one it replaced goes after its last recording.
function releaseModel( current: LoadedModel ) {
	if ( current.running > 0 ) {
		return;
	}
	if ( current !== loaded ) {
		disposeModel( current );
		return;
	}
	clearTimeout( unloadTimer );
	unloadTimer = setTimeout( () => {
		loaded = undefined;
		disposeModel( current );
	}, UNLOAD_AFTER_MS );
	unloadTimer.unref();
}

/**
 * The text spoken in a recording. `language` is a hint, such as the app's language: the model
 * detects the language itself when it doesn't know the hint. The system's always uses the app's.
 */
export async function transcribeVoiceInput(
	samples: Float32Array,
	{ language }: { language?: string } = {}
): Promise< string > {
	if ( samples.length > VOICE_INPUT_MAX_SAMPLES ) {
		throw new Error( 'The recording is too long.' );
	}
	const id = getSpeechModel();
	if ( id === 'system' ) {
		return transcribeWithSystemSpeech( samples );
	}
	await prepareVoiceInput( id );
	const current = loadModel( id );
	current.running++;
	try {
		const model = await current.model;
		const hint = language?.toLowerCase().split( /[-_]/ )[ 0 ];
		const { text } = await model.transcribe( samples, {
			timestamps: 'none',
			...( hint && model.capabilities.languages.includes( hint ) ? { language: hint } : {} ),
		} );
		return text.trim();
	} finally {
		current.running--;
		releaseModel( current );
	}
}
