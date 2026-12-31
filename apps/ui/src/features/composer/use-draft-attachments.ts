import { watchComposerFilePaste } from '@studio/agent/protocol/composer-attachments';
import {
	useCallback,
	useEffect,
	useMemo,
	useSyncExternalStore,
	type ChangeEvent,
	type RefObject,
} from 'react';
import {
	useComposerAttachments,
	useComposerDrop,
	type ComposerAttachment,
} from '@/data/use-composer-attachments';
import {
	getAnnotationsAttachment,
	isStagedAnnotation,
	removeAnnotations,
	useSiteAnnotations,
} from '@/features/annotations';
import { usePendingDraftAttachments } from './draft-store';
import { pendingComposerFilesSlot } from './pending-files';

// File/image attachments (attach button, drop and paste). Images ride as
// base64 content blocks; other files are referenced by disk path. The site's
// staged annotations show first, as one file.
export function useDraftAttachments( {
	draftKey,
	initialAttachments,
	editing,
	siteId,
	annotationSiteId,
	dropTarget,
	textareaRef,
	disabled = false,
	siteFiles = false,
}: {
	draftKey?: string;
	initialAttachments: ComposerAttachment[];
	editing: boolean;
	siteId?: string;
	annotationSiteId?: string;
	dropTarget: HTMLElement | null;
	textareaRef: RefObject< { focus(): void } | null >;
	disabled?: boolean;
	siteFiles?: boolean;
} ) {
	// A read can finish while the user edits a queued message. Keep each
	// draft's uploads and failures with the draft that owns them.
	const draft = useComposerAttachments( initialAttachments, { retainFailures: true, siteFiles } );
	usePendingDraftAttachments( draftKey, draft );
	const edit = useComposerAttachments( [], { retainFailures: true } );
	const {
		error: attachmentError,
		errorKind: attachmentErrorKind,
		dismissError: dismissAttachmentError,
		attachments,
		addFiles,
		addDroppedImage,
		hasFailedAttachment,
		pendingAttachments,
		attachmentStatus,
		removeAttachment,
		restore: restoreAttachments,
		pasteHandlers,
	} = editing ? edit : draft;
	const pendingFiles = useSyncExternalStore(
		pendingComposerFilesSlot.subscribe,
		pendingComposerFilesSlot.getSnapshot
	);
	useEffect( () => {
		if (
			! siteId ||
			pendingFiles?.siteId !== siteId ||
			pendingComposerFilesSlot.getSnapshot() !== pendingFiles
		)
			return;
		pendingComposerFilesSlot.clear( pendingFiles );
		void addFiles( pendingFiles.files ).then( () => textareaRef.current?.focus() );
	}, [ addFiles, pendingFiles, siteId, textareaRef ] );
	const { notes } = useSiteAnnotations( annotationSiteId );
	const stagedNotes = useMemo( () => notes.filter( isStagedAnnotation ), [ notes ] );
	const annotationsAttachment = stagedNotes.length ? getAnnotationsAttachment( stagedNotes ) : null;
	const shownAttachments = annotationsAttachment
		? [ annotationsAttachment, ...attachments ]
		: attachments;
	const focusComposer = useCallback( () => textareaRef.current?.focus(), [ textareaRef ] );
	const isDraggingFiles = useComposerDrop( dropTarget, {
		addFiles,
		addDroppedImage,
		onDrop: focusComposer,
	} );

	useEffect( () => {
		if ( disabled ) return;
		return watchComposerFilePaste( ( files ) => {
			void addFiles( files );
			textareaRef.current?.focus();
		} );
	}, [ addFiles, disabled, textareaRef ] );

	const onFileInputChange = useCallback(
		( event: ChangeEvent< HTMLInputElement > ) => {
			if ( event.target.files && event.target.files.length > 0 ) {
				void addFiles( event.target.files );
			}
			// Reset so picking the same file again re-triggers change.
			event.target.value = '';
		},
		[ addFiles ]
	);

	const removeShownAttachment = ( attachment: ComposerAttachment ) =>
		attachment === annotationsAttachment && annotationSiteId
			? removeAnnotations(
					annotationSiteId,
					stagedNotes.map( ( note ) => note.id )
			  )
			: removeAttachment( attachment.id );

	const { pendingAttachments: editPending, restore: restoreEdit } = edit;
	return {
		draftAttachments: draft.attachments,
		resetEditAttachments: useCallback(
			( next: ComposerAttachment[] ) => {
				for ( const pending of editPending ) pending.cancel();
				restoreEdit( next );
			},
			[ editPending, restoreEdit ]
		),
		addFiles,
		attachmentError,
		attachmentErrorKind,
		dismissAttachmentError,
		attachments,
		restoreAttachments,
		pasteHandlers,
		stagedNotes,
		annotationsAttachment,
		shownAttachments,
		removeShownAttachment,
		isDraggingFiles,
		hasFailedAttachment,
		pendingAttachments,
		attachmentStatus,
		focusComposer,
		onFileInputChange,
	};
}
