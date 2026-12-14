import { createPendingSlot } from '@/lib/pending-slot';

// Where a deep link that opens Add site was shared, for the created site's Tracks event.
export const pendingSiteRefSlot = createPendingSlot< string >();
