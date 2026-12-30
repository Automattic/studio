import { __ } from '@wordpress/i18n';

/**
 * Every feature that isn't on for everyone yet. Each is off by default and has a toggle in
 * Settings ▸ General ▸ Experimental. An entry ends by being removed: the feature ships to everyone,
 * or it is deleted. See `docs/design-docs/experimental-features.md`.
 */

export const EXPERIMENTAL_FEATURE_IDS = [
	'multiplayer',
	'reprintPull',
	'agentUiControl',
	'terminal',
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
	agentUiControl: {
		name: () => __( 'Agent controls the app' ),
		description: () =>
			__( 'Let the agent open tabs, move between screens, tidy chats and change settings.' ),
		owner: 'senadir',
		envVar: 'STUDIO_AGENT_UI_CONTROL',
	},
	terminal: {
		name: () => __( 'Terminal' ),
		description: () =>
			__( 'Open a terminal next to a site’s preview. Studio Code can run commands in it.' ),
		owner: 'senadir',
		envVar: 'STUDIO_TERMINAL',
		internal: true,
	},
};
