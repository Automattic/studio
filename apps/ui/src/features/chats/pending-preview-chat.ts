import { createPendingSlot } from '@/lib/pending-slot';

export const pendingPreviewChat = createPendingSlot< { siteId: string; prompt: string } >();
