import { createPendingSlot } from '@/lib/pending-slot';
import type { SitePrompt } from '@/features/composer';

export const pendingPreviewChat = createPendingSlot< SitePrompt & { siteId: string } >();
