import { __ } from '@wordpress/i18n';

/**
 * Every feature that isn't on for everyone yet. Each is off by default and has a toggle in
 * Settings ▸ General ▸ Experimental. An entry ends by being removed: the feature ships to everyone,
 * or it is deleted. See `docs/design-docs/experimental-features.md`.
 */

export const EXPERIMENTAL_FEATURE_IDS = [
	'multiplayer',
	'reprintPull',
	'terminal',
	'testingTools',
	'voiceInput',
] as const;

export type ExperimentalFeatureId = ( typeof EXPERIMENTAL_FEATURE_IDS )[ number ];

export interface ExperimentalFeature {
	name: () => string;
	description: () => string;
	// The GitHub user who decides when the feature moves on.
	owner: string;
	// Also turns the feature on when set in the environment of the CLI or of the Studio app, whose CLI
	// processes inherit it.
	envVar: string;
	// Offered in Settings only to people signed in with an Automattic account.
	internal?: boolean;
	// The computers the feature runs on, as Node's `<platform>-<arch>`; all of them when left out.
	// On the others it is off and has no toggle.
	platforms?: readonly string[];
}

export const EXPERIMENTAL_FEATURES: Record< ExperimentalFeatureId, ExperimentalFeature > = {
	multiplayer: {
		name: () => __( 'Multiplayer mode' ),
		description: () => __( 'Chat with several bots in the same conversation.' ),
		owner: 'chubes4',
		envVar: 'STUDIO_MULTIPLAYER',
		internal: true,
	},
	reprintPull: {
		name: () => __( 'Pull with Reprint' ),
		description: () =>
			__( 'Pull WordPress.com sites with Reprint instead of from a Jetpack Backup.' ),
		owner: 'chubes4',
		envVar: 'STUDIO_ENABLE_PULL_REPRINT',
	},
	terminal: {
		name: () => __( 'Terminal' ),
		description: () =>
			__( 'Open a terminal next to a site’s preview. Studio Code can run commands in it.' ),
		owner: 'senadir',
		envVar: 'STUDIO_TERMINAL',
		internal: true,
	},
	testingTools: {
		name: () => __( 'Testing tools' ),
		description: () =>
			__(
				'Let agents click through your local sites in a hidden browser, to test them and find what makes them slow.'
			),
		owner: 'chubes4',
		envVar: 'STUDIO_TESTING_TOOLS',
	},
	voiceInput: {
		name: () => __( 'Voice input' ),
		description: () => __( 'Speak your message in the composer instead of typing it.' ),
		owner: 'senadir',
		envVar: 'STUDIO_VOICE_INPUT',
		// The ones transcribe.cpp publishes a native library for.
		platforms: [ 'darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64', 'win32-x64' ],
	},
};
