import type { TourProgress } from '../types';
import type { OnboardingHints } from '@studio/common/lib/user-settings/user-preferences';

export function readTourProgress( hints: OnboardingHints ): TourProgress {
	return {
		step: hints.walkthroughStep,
		pause: hints.walkthroughPause,
		gallery: hints.walkthroughGallery,
	};
}

// IPC preserves undefined, so omit untouched fields from the stored patch.
export function tourProgressPatch( { step, pause, gallery }: TourProgress ): OnboardingHints {
	return {
		...( step !== undefined && { walkthroughStep: step } ),
		...( pause !== undefined && { walkthroughPause: pause } ),
		...( gallery !== undefined && { walkthroughGallery: gallery } ),
	};
}
