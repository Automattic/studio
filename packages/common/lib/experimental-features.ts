import { readConfigSync } from '@studio/common/lib/config/store';
import {
	EXPERIMENTAL_FEATURES,
	type ExperimentalFeatureId,
} from '@studio/common/lib/experimental-features-list';

/**
 * Whether an experimental feature is on. Once it is ready to try, the choice made in Settings
 * decides; until then, or without a choice, its environment variable does. Read synchronously
 * because yargs builds commands' options synchronously.
 */
export function isExperimentalFeatureEnabled( id: ExperimentalFeatureId ): boolean {
	const { envVar, stage } = EXPERIMENTAL_FEATURES[ id ];
	const choice =
		stage === 'ready-to-try'
			? readConfigSync().preferences.experimentalFeatures?.[ id ]
			: undefined;
	return choice ?? ! [ undefined, '', '0', 'false' ].includes( process.env[ envVar ] );
}
