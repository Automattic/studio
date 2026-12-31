import { app } from 'electron';
import fs from 'fs';
import path from 'path';

/**
 * Tells voice input where the program is that reaches the speech model of macOS. It is built into
 * packaged apps only (see forge.config.ts), beside the archive because the system runs it.
 */
export function setupSystemSpeech() {
	if ( process.platform !== 'darwin' || ! app.isPackaged ) {
		return;
	}
	const program = path.join(
		app.getAppPath().replace( /app\.asar$/, 'app.asar.unpacked' ),
		'native',
		'system-speech'
	);
	if ( fs.existsSync( program ) ) {
		process.env.STUDIO_SYSTEM_SPEECH = program;
	}
}
