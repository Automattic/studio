import { createPendingSlot } from '@/lib/pending-slot';

export interface LinkedSiteSetup {
	name?: string;
	prompt?: string;
}

export const pendingSitePromptSlot = createPendingSlot< LinkedSiteSetup >();
