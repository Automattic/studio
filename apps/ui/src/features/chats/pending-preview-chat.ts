import { createPendingSlot } from '@/lib/pending-slot';
import type { AiModelId } from '@/data/core';
import type { ComposerAttachment } from '@/data/use-composer-attachments';
import type { ThinkingSetting } from '@studio/agent/protocol/thinking';

export interface SitePrompt {
	prompt: string;
	attachments?: ComposerAttachment[];
	model?: AiModelId;
	thinking?: ThinkingSetting;
}

export const pendingPreviewChat = createPendingSlot< SitePrompt & { siteId: string } >();
