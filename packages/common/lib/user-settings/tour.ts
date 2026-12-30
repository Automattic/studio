import { WHATS_NEW_VERSION } from '@studio/common/constants';
import { updateConfig } from '@studio/common/lib/config/store';
import { onboardingHintsSchema } from './user-preferences';

/** Capture first-use eligibility before launch stats or welcome completion are written. */
export async function initializeTour(): Promise< void > {
	await updateConfig( ( { preferences, stats, sites, snapshots } ) => {
		if ( preferences.onboardingHints?.walkthroughStep !== undefined ) return;
		const hints = onboardingHintsSchema.catch( {} ).parse( preferences.onboardingHints );
		const usedBefore =
			preferences.onboardingCompleted === true ||
			Object.keys( stats.lastBump ).length > 0 ||
			hints.migratedFromClassic === true ||
			hints.tourCompletedVersion !== undefined ||
			hints.tourDismissedVersion !== undefined ||
			hints.whatsNewSeenVersion !== undefined ||
			sites.length > 0 ||
			snapshots.length > 0;
		preferences.onboardingHints = {
			...hints,
			...( ! usedBefore && { whatsNewSeenVersion: WHATS_NEW_VERSION } ),
			walkthroughStep: usedBefore ? 'ineligible' : 'create',
		};
	} );
}
