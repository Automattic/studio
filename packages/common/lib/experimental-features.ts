import { readConfigSync } from '@studio/common/lib/config/store';
import {
	EXPERIMENTAL_FEATURES,
	type ExperimentalFeatureId,
} from '@studio/common/lib/experimental-features-list';

/**
 * Whether an experimental feature is on: the choice made in Settings, or its environment variable
 * when there is none. Read synchronously because yargs builds commands' options synchronously.
 */
export function isExperimentalFeatureEnabled( id: ExperimentalFeatureId ): boolean {
	return (
		readConfigSync().preferences.experimentalFeatures?.[ id ] ??
		! [ undefined, '', '0', 'false' ].includes( process.env[ EXPERIMENTAL_FEATURES[ id ].envVar ] )
	);
}
