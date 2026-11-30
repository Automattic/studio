import { isStudioChatImageMimeType } from '@studio/agent/protocol/chat-images';
import { getComposerAttachmentImageSrc } from '@studio/agent/protocol/composer-attachment-preview';
import { placeOutsideTarget } from '@studio/agent/protocol/inspector/page-script';
import {
	DropOverlay,
	FieldError,
	AttachmentRemoveButton,
	Button,
	IconButton,
	Kbd,
	Switch,
	Textarea,
	Tooltip,
	TooltipContent,
	TooltipTrigger,
	VisuallyHidden,
} from '@studio/ds';
import { PaperclipIcon, ArrowUpIcon, TrashIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { displayShortcut } from '@wordpress/keycodes';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useSaveUserPreferences, useUserPreferences } from '@/data/queries/use-user-preferences';
import { useComposerAttachments, useFileDrop } from '@/data/use-composer-attachments';
import { isImeComposing, isShortcut } from '@/lib/keyboard';
import {
	changeAnnotation,
	closeAnnotationEditor,
	escapeAnnotations,
	getSiteAnnotations,
	hasAnnotationContent,
	isAnnotationsBusy,
	setAnnotationsPreparing,
	removeAnnotations,
	stageAnnotations,
	useSiteAnnotations,
	type PreviewAnnotation,
} from './store';
import styles from './style.module.css';
import { ANNOTATION_SHAKE_MS, useAnnotationFeedback } from './use-annotation-feedback';
import type { ComposerImageAttachment } from '@studio/agent/protocol/composer-attachments';
import type { InspectorAnchor } from '@studio/agent/protocol/inspector/page-script';
import type { CSSProperties } from 'react';

export type AnnotationAnchor = InspectorAnchor;

export function isSameAnnotationAnchor( a: AnnotationAnchor | null, b: AnnotationAnchor | null ) {
	if ( ! a || ! b ) return a === b;
	return (
		a.left === b.left &&
		a.top === b.top &&
		a.rect?.left === b.rect?.left &&
		a.rect?.top === b.rect?.top &&
		a.rect?.width === b.rect?.width &&
		a.rect?.height === b.rect?.height
	);
}

interface EditorPosition {
	left: number;
	top: number;
	maxHeight: number;
}

interface Size {
	width: number;
	height: number;
}

interface AnnotationOverlayProps {
	siteId: string;
	// Where the open note's editor hangs, in the overlay's coordinates.
	anchor: AnnotationAnchor | null;
	// Sends the notes (all of them with the chat draft, or just `noteIds`).
	onSend: ( noteIds?: string[] ) => void;
	onEscape?: () => boolean;
}

const EDGE = 8;
const CORNER_OFFSET = 8;

/**
 * Hangs the editor off the marker, on the side away from the annotated target.
 * A marker that sits on its target gets a spot just outside it instead. With
 * no room on that side, the editor flips to the other one.
 */
export function placeAnnotationEditor(
	anchor: AnnotationAnchor,
	editor: Size,
	container: Size
): EditorPosition {
	const { rect } = anchor;
	const at = rect
		? placeOutsideTarget( anchor, rect, container, 0, {
				width: editor.width + CORNER_OFFSET + EDGE,
				height: editor.height + CORNER_OFFSET + EDGE,
		  } )
		: anchor;
	const leftOfTarget = !! rect && at.left <= rect.left;
	const aboveTarget = !! rect && at.top <= rect.top;

	const toLeft = at.left - CORNER_OFFSET - editor.width;
	const toRight = at.left + CORNER_OFFSET;
	const goLeft = leftOfTarget ? toLeft >= EDGE : toRight + editor.width > container.width - EDGE;
	const desiredLeft = goLeft ? toLeft : toRight;
	const left = Math.max( EDGE, Math.min( desiredLeft, container.width - editor.width - EDGE ) );
	const markerOffset = left === desiredLeft ? CORNER_OFFSET : 22;

	const below = Math.max( 0, container.height - EDGE - at.top - markerOffset );
	const above = Math.max( 0, at.top - markerOffset - EDGE );
	const [ wanted, other ] = aboveTarget ? [ above, below ] : [ below, above ];
	const goBelow =
		( editor.height <= wanted || ( editor.height > other && wanted >= other ) ) !== aboveTarget;
	const maxHeight = goBelow ? below : above;
	const top = goBelow
		? at.top + markerOffset
		: at.top - markerOffset - Math.min( editor.height, maxHeight );
	return { left, top, maxHeight };
}

/** The note editor drawn over an annotated preview. */
export function AnnotationOverlay( { siteId, anchor, onSend, onEscape }: AnnotationOverlayProps ) {
	const annotations = useSiteAnnotations( siteId );
	const { active, notes, editingId, blockedNavigation } = annotations;
	const busy = isAnnotationsBusy( annotations );
	const note = notes.find( ( item ) => item.id === editingId );

	useEffect( () => {
		if ( ! active ) return;
		const onKeyDown = ( event: KeyboardEvent ) => {
			if (
				event.key !== 'Escape' ||
				event.defaultPrevented ||
				document.querySelector( '[data-slot="dialog-content"]:not([data-closed])' )
			) {
				return;
			}
			event.preventDefault();
			if ( ! onEscape?.() ) escapeAnnotations( siteId );
		};
		document.addEventListener( 'keydown', onKeyDown );
		return () => document.removeEventListener( 'keydown', onKeyDown );
	}, [ active, siteId, onEscape ] );

	return (
		<div className={ styles.overlay } data-annotation-overlay>
			{ active && note && anchor ? (
				<NoteEditor
					key={ note.id }
					siteId={ siteId }
					note={ note }
					anchor={ anchor }
					busy={ busy }
					blockedNavigation={ blockedNavigation }
					onSend={ onSend }
				/>
			) : null }
		</div>
	);
}

function NoteEditor( {
	siteId,
	note,
	anchor,
	busy,
	blockedNavigation,
	onSend,
}: {
	siteId: string;
	note: PreviewAnnotation;
	anchor: AnnotationAnchor;
	busy: boolean;
	blockedNavigation?: number;
	onSend: ( noteIds?: string[] ) => void;
} ) {
	const editorRef = useRef< HTMLDivElement | null >( null );
	const [ editorNode, setEditorNode ] = useState< HTMLDivElement | null >( null );
	const fileInputRef = useRef< HTMLInputElement | null >( null );
	const feedback = useAnnotationFeedback( blockedNavigation, true );
	useEffect( () => {
		if ( feedback === 'shake' ) editorRef.current?.querySelector( 'textarea' )?.focus();
	}, [ feedback, blockedNavigation ] );
	const [ position, setPosition ] = useState< { left: number; top: number; maxHeight?: number } >( {
		left: EDGE,
		top: EDGE,
	} );
	const {
		attachments,
		addFiles,
		removeAttachment,
		pasteHandlers,
		error: attachmentError,
		setError: setAttachmentError,
	} = useComposerAttachments( note.images );
	// Drawing annotations keep their captured page image first.
	const visibleAttachments = note.kind === 'drawing' ? attachments.slice( 1 ) : attachments;
	const addImages = useCallback(
		( files: FileList | File[] ) => {
			const list = Array.from( files );
			if ( list.some( ( file ) => ! isStudioChatImageMimeType( file.type ) ) ) {
				setAttachmentError( __( 'Only PNG, JPEG, GIF, and WebP images can be attached' ) );
				return;
			}
			const otherImages = getSiteAnnotations( siteId )
				.notes.filter( ( item ) => item.id !== note.id )
				.flatMap( ( item ) => item.images );
			setAnnotationsPreparing( siteId, true );
			void addFiles( list, otherImages ).finally( () => setAnnotationsPreparing( siteId, false ) );
		},
		[ addFiles, note.id, siteId, setAttachmentError ]
	);
	const isDragging = useFileDrop( editorNode, addImages );

	useEffect( () => {
		changeAnnotation( siteId, note.id, { images: attachments as ComposerImageAttachment[] } );
	}, [ attachments, note.id, siteId ] );

	useLayoutEffect( () => {
		const editor = editorRef.current;
		const container = editor?.parentElement;
		if ( ! editor || ! container ) return;
		const measure = () => {
			const { left, top, maxHeight } = placeAnnotationEditor(
				anchor,
				{ width: editor.offsetWidth, height: Math.max( editor.offsetHeight, editor.scrollHeight ) },
				{ width: container.clientWidth, height: container.clientHeight }
			);
			setPosition( ( old ) =>
				old.left === left && old.top === top && old.maxHeight === maxHeight
					? old
					: { left, top, maxHeight }
			);
		};
		measure();
		const observer = new ResizeObserver( measure );
		observer.observe( container );
		observer.observe( editor );
		return () => observer.disconnect();
	}, [ anchor ] );

	const hasContent = hasAnnotationContent( note );
	const { data: preferences } = useUserPreferences();
	const savePreferences = useSaveUserPreferences();
	const batchNotes = preferences?.batchAnnotations ?? true;
	const submit = ( sendImmediately = false ) => {
		if ( ! hasContent || busy ) return;
		if ( batchNotes && ! sendImmediately ) stageAnnotations( siteId, [ note.id ], true );
		else onSend( [ note.id ] );
		closeAnnotationEditor( siteId );
	};

	return (
		<div
			ref={ ( node ) => {
				editorRef.current = node;
				setEditorNode( node );
			} }
			role="group"
			aria-label={ __( 'Annotation' ) }
			className={ styles.editor }
			data-feedback={ feedback ?? undefined }
			style={
				{ ...position, '--error-shake-duration': `${ ANNOTATION_SHAKE_MS }ms` } as CSSProperties
			}
		>
			{ feedback && (
				<VisuallyHidden role="alert">
					{ __( 'Add or delete this annotation before starting another.' ) }
				</VisuallyHidden>
			) }
			{ isDragging ? <DropOverlay>{ __( 'Drop to attach' ) }</DropOverlay> : null }
			{ visibleAttachments.length ? (
				<ul className={ styles.images } aria-label={ __( 'Attachments' ) }>
					{ visibleAttachments.map( ( attachment ) => (
						<li key={ attachment.id } className={ styles.image }>
							<img
								src={ getComposerAttachmentImageSrc( attachment ) ?? undefined }
								alt={ attachment.name }
							/>
							{ note.kind !== 'region' || attachment.id !== note.images[ 0 ]?.id ? (
								<AttachmentRemoveButton
									label={ __( 'Remove attachment' ) }
									onClick={ () => removeAttachment( attachment.id ) }
								/>
							) : null }
						</li>
					) ) }
				</ul>
			) : null }
			<Textarea
				className={ styles.input }
				autoFocus
				rows={ 1 }
				maxLength={ 10000 }
				variant="group"
				size="sm"
				aria-label={ __( 'Describe the change' ) }
				placeholder={ __( 'Describe the change' ) }
				value={ note.comment }
				onChange={ ( event ) =>
					changeAnnotation( siteId, note.id, { comment: event.target.value } )
				}
				onPaste={ pasteHandlers.onPaste }
				onKeyDown={ ( event ) => {
					if ( isImeComposing( event ) || event.key !== 'Enter' || event.shiftKey ) return;
					event.preventDefault();
					submit( isShortcut( event.nativeEvent, 'Enter' ) );
				} }
			/>
			{ attachmentError ? <FieldError role="alert">{ attachmentError }</FieldError> : null }
			<div className={ styles.toolbar }>
				<IconButton
					size="icon"
					shape="round"
					icon={ <PaperclipIcon /> }
					label={ __( 'Attach image' ) }
					onClick={ () => fileInputRef.current?.click() }
				/>
				<IconButton
					size="icon"
					shape="round"
					destructive
					icon={ <TrashIcon /> }
					label={ __( 'Delete annotation' ) }
					disabled={ busy }
					onClick={ () => removeAnnotations( siteId, [ note.id ] ) }
				/>

				<input
					ref={ fileInputRef }
					type="file"
					accept="image/png,image/jpeg,image/gif,image/webp"
					multiple
					hidden
					onChange={ ( event ) => {
						if ( event.target.files ) addImages( event.target.files );
						event.target.value = '';
					} }
				/>
				<div className={ styles.submitActions }>
					<label className={ styles.batchControl }>
						{ __( 'Batch' ) }
						<Switch
							size="sm"
							aria-label={ __( 'Batch notes' ) }
							checked={ batchNotes }
							onCheckedChange={ ( batchAnnotations ) =>
								savePreferences.mutate( { batchAnnotations } )
							}
						/>
					</label>
					<Tooltip>
						<TooltipTrigger
							render={
								<Button
									variant="accent"
									size="icon"
									shape="round"
									aria-label={
										batchNotes ? __( 'Add annotation to batch' ) : __( 'Send annotation' )
									}
									disabled={ ! hasContent || busy }
									onClick={ () => submit() }
								/>
							}
						>
							<ArrowUpIcon />
						</TooltipTrigger>
						<TooltipContent className={ styles.submitTooltip }>
							<span className={ styles.shortcutRow }>
								{ batchNotes ? __( 'Add' ) : __( 'Send' ) }
								<Kbd>{ '↵' }</Kbd>
							</span>
							{ batchNotes && (
								<>
									<span className={ styles.submitSeparator } aria-hidden="true" />
									<span className={ styles.shortcutRow }>
										{ __( 'Send' ) }
										<Kbd>{ displayShortcut.primary( '↵' ) }</Kbd>
									</span>
								</>
							) }
						</TooltipContent>
					</Tooltip>
				</div>
			</div>
		</div>
	);
}
