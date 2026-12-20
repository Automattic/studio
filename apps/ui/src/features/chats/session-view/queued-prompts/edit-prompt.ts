import { buildAnnotationSubmission } from '@/features/annotations';
import {
	composerSubmission,
	toComposerDraftAttachments,
	type ComposerDraft,
} from '@/features/composer';
import { toComposerSendAttachments } from '@/data/use-composer-attachments';
import type { QueuedPrompt } from '@/data/agent-runs/use-agent-run';

export function getQueuedPromptDraft( item: QueuedPrompt ): ComposerDraft {
	return {
		text: item.annotationDraft?.text ?? item.displayMessage ?? item.prompt,
		attachments: toComposerDraftAttachments( item ),
		reply: item.reply,
	};
}

export function updateQueuedPromptDraft( item: QueuedPrompt, draft: ComposerDraft ): QueuedPrompt {
	const remaining = new Set( draft.attachments.map( ( file ) => file.id ) );
	const notes = item.annotationDraft?.notes
		.map( ( note ) => ( {
			...note,
			images: note.images.filter( ( image ) => remaining.has( image.id ) ),
		} ) )
		.filter( ( note ) => note.comment.trim() || note.images.length );
	const submission = notes?.length
		? buildAnnotationSubmission( draft.text, toComposerSendAttachments( draft.attachments ), notes )
		: composerSubmission( draft.text, draft.attachments, [] );
	return {
		...item,
		annotationDraft: undefined,
		visualAnnotations: undefined,
		displayMessage: undefined,
		...submission.options,
		prompt: submission.prompt,
		reply: draft.reply,
	};
}
