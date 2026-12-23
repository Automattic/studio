import { __ } from '@wordpress/i18n';

/**
 * Every feature that isn't on for everyone yet. All are off by default, and each entry ends by being
 * removed: the feature ships to everyone, or it is deleted. See
 * `docs/design-docs/experimental-features.md`.
 */

export const EXPERIMENTAL_FEATURE_IDS = [ 'multiplayer', 'reprintPull' ] as const;

export type ExperimentalFeatureId = ( typeof EXPERIMENTAL_FEATURE_IDS )[ number ];

export interface ExperimentalFeature {
	name: () => string;
	description: () => string;
	// The GitHub user who decides when the feature moves on.
	owner: string;
	// Turns the feature on when set in the environment of the CLI or of the Studio app, whose CLI
	// processes inherit it.
	envVar: string;
	// `in-development` turns on with the variable only. `ready-to-try` also gets a toggle in
	// Settings ▸ General ▸ Experimental.
	stage: 'in-development' | 'ready-to-try';
}

export const EXPERIMENTAL_FEATURES: Record< ExperimentalFeatureId, ExperimentalFeature > = {
	multiplayer: {
		name: () => __( 'Multiplayer mode' ),
		description: () => __( 'Chat with several bots in the same conversation.' ),
		owner: 'chubes4',
		envVar: 'STUDIO_MULTIPLAYER',
		stage: 'in-development',
	},
	reprintPull: {
		name: () => __( 'Pull with Reprint' ),
		description: () =>
			__( 'Pull WordPress.com sites with Reprint instead of from a Jetpack Backup.' ),
		owner: 'chubes4',
		envVar: 'STUDIO_ENABLE_PULL_REPRINT',
		stage: 'in-development',
	},
};

// The features people can turn on in Settings.
export function getFeaturesToTry(): ExperimentalFeatureId[] {
	return EXPERIMENTAL_FEATURE_IDS.filter(
		( id ) => EXPERIMENTAL_FEATURES[ id ].stage === 'ready-to-try'
	);
}
