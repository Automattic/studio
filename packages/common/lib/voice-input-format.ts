/**
 * What the composer and a host agree on for voice input. Free of Node imports, so the UI can
 * import it.
 */

/** The audio the speech model reads: mono 32-bit float samples at this rate. */
export const VOICE_INPUT_SAMPLE_RATE = 16_000;
/** The longest recording a host accepts: ten minutes. */
export const VOICE_INPUT_MAX_SAMPLES = VOICE_INPUT_SAMPLE_RATE * 60 * 10;

export type VoiceInputStatus =
	| { model: 'missing'; totalBytes: number }
	| { model: 'downloading'; downloadedBytes: number; totalBytes: number }
	| { model: 'ready' };
