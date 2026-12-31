/**
 * What the composer and a host agree on for voice input. Free of Node imports, so the UI can
 * import it.
 */

/** The audio the speech model reads: mono 32-bit float samples at this rate. */
export const VOICE_INPUT_SAMPLE_RATE = 16_000;
/** The longest recording a host accepts: ten minutes. */
export const VOICE_INPUT_MAX_SAMPLES = VOICE_INPUT_SAMPLE_RATE * 60 * 10;

// `system` is the one that comes with macOS.
export const SPEECH_MODEL_IDS = [ 'system', 'whisper-base', 'parakeet-v3' ] as const;
export type SpeechModelId = ( typeof SPEECH_MODEL_IDS )[ number ];
export type DownloadedSpeechModelId = Exclude< SpeechModelId, 'system' >;
export const DEFAULT_SPEECH_MODEL: SpeechModelId = 'whisper-base';

/** The size of each speech model WordPress Studio downloads. */
export const SPEECH_MODEL_BYTES: Record< DownloadedSpeechModelId, number > = {
	'whisper-base': 84_962_880,
	'parakeet-v3': 485_425_504,
};

/**
 * Whether a host has a speech model. A missing one can be downloaded, by macOS when it has no
 * size. One that is unavailable can't run on the host, or doesn't know the app's language.
 */
export type VoiceInputStatus =
	| { model: 'unavailable' }
	| { model: 'missing'; totalBytes?: number }
	| { model: 'downloading'; downloadedBytes: number; totalBytes: number }
	| { model: 'ready' };
