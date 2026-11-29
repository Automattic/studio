import { validateStudioVisualAnnotations } from '@studio/agent/protocol/visual-annotations';
import { __ } from '@wordpress/i18n';
import { toComposerSendAttachments } from '@/data/use-composer-attachments';
import { toComposerDraftAttachments, type ComposerDraft } from '@/features/composer';
import type { QueuedPrompt } from '@/data/agent-runs/use-agent-run';

function hasAnnotationCaption( item: QueuedPrompt ) {
	const first = item.visualAnnotations?.[ 0 ];
	return !! first && ! first.tag && ! first.elementLabel && first.comment === item.displayMessage;
}

function getEditableText( item: QueuedPrompt ) {
	return item.visualAnnotations?.length && ! hasAnnotationCaption( item )
		? ''
		: item.displayMessage ?? item.prompt;
}

export function getQueuedPromptDraft( item: QueuedPrompt ): ComposerDraft {
	return {
		text: getEditableText( item ),
		attachments: toComposerDraftAttachments( item ),
		reply: item.reply,
	};
}

export function updateQueuedPromptDraft( item: QueuedPrompt, draft: ComposerDraft ): QueuedPrompt {
	const { images, files } = toComposerSendAttachments( draft.attachments );
	const previous = getEditableText( item );
	const prompt =
		draft.text === previous
			? item.prompt
			: item.visualAnnotations?.length
			? previous && item.prompt.startsWith( previous )
				? ( draft.text + item.prompt.slice( previous.length ) ).trimStart()
				: [ draft.text, item.prompt ].filter( Boolean ).join( '\n\n' )
			: draft.text || __( 'Please review the attached files.' );
	const imageIds = new Set( images?.map( ( image ) => image.id ) );
	const notes = item.visualAnnotations
		?.slice( hasAnnotationCaption( item ) ? 1 : 0 )
		.map( ( note ) => {
			const remaining = note.imageIds?.filter( ( id ) => imageIds.has( id ) );
			return { ...note, imageIds: remaining?.length ? remaining : undefined };
		} )
		.filter( ( note ) => note.comment.trim() || note.imageIds?.length );
	const visualAnnotations = notes
		? [ ...( draft.text ? [ { comment: draft.text } ] : [] ), ...notes ]
		: undefined;
	return {
		...item,
		prompt,
		displayMessage: draft.text,
		images,
		files,
		reply: draft.reply,
		visualAnnotations: validateStudioVisualAnnotations(
			visualAnnotations?.length ? visualAnnotations : undefined,
			images
		),
	};
}
