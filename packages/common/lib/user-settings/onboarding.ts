import { readConfig, updateConfig } from '@studio/common/lib/config/store';
import { onboardingHintsSchema } from './user-preferences';

/** Capture first-use eligibility before launch stats or welcome completion are written. */
export async function initializeWalkthrough(): Promise< void > {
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
			walkthroughStep: usedBefore ? 'ineligible' : 'create',
		};
	} );
}

export async function readOnboardingCompleted(): Promise< boolean > {
	return ( await readConfig() ).preferences.onboardingCompleted === true;
}

/**
 * Returns whether this write completed onboarding for the first time. Onboarding tells the person
 * how usage statistics are shared, so finishing it also counts as seeing the usage notice.
 */
export async function writeOnboardingCompleted( completed: boolean ): Promise< boolean > {
	return updateConfig( ( { preferences } ) => {
		const wasCompleted = preferences.onboardingCompleted === true;
		preferences.onboardingCompleted = completed;
		const firstCompletion = completed && ! wasCompleted;
		if ( firstCompletion ) {
			preferences.usageNoticeSeen = true;
		}
		return firstCompletion;
	} );
}

// People who were using Studio before usage statistics were linked to the account see the notice
// once, unless they turned usage statistics off: nothing is linked for them. Having a site counts
// as much as finished onboarding: the Welcome dialog only opens with no sites, so people who had
// sites before `onboardingCompleted` existed never got it set.
export async function readUsageNoticePending(): Promise< boolean > {
	const { preferences, sites } = await readConfig();
	return (
		( preferences.onboardingCompleted === true || sites.length > 0 ) &&
		preferences.usageNoticeSeen !== true &&
		preferences.analyticsOptOut !== true
	);
}

export async function writeUsageNoticeSeen(): Promise< void > {
	await updateConfig( ( { preferences } ) => {
		preferences.usageNoticeSeen = true;
	} );
}
