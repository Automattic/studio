import { isStudioChatImageMimeType } from '@studio/agent/protocol/chat-images';
import { getComposerAttachmentImageSrc } from '@studio/agent/protocol/composer-attachment-preview';
import { getComposerClipboardFiles } from '@studio/agent/protocol/composer-attachments';
import {
	AttachmentRemoveButton,
	Button,
	DropOverlay,
	FieldError,
	IconButton,
	Textarea,
	Tooltip,
	TooltipShortcutContent,
	TooltipTrigger,
	VisuallyHidden,
} from '@studio/ds';
import { ArrowUpIcon, CheckIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { displayShortcut } from '@wordpress/keycodes';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { useUserPreferences } from '@/data/queries/use-user-preferences';
import { useComposerAttachments, useFileDrop } from '@/data/use-composer-attachments';
import { isImeComposing, matchesShortcutModifiers, usePrimaryModifier } from '@/lib/keyboard';
import {
	closestRegionCorner,
	getRegionBounds,
	regionEditorPosition,
	REGION_EDITOR_HEIGHT,
} from './region-position';
import {
	cancelAnnotationDiscard,
	changeAnnotation,
	closeAnnotationEditor,
	escapeAnnotations,
	getSiteAnnotations,
	hasAnnotationContent,
	isAnnotationCapture,
	isAnnotationsBusy,
	removeAnnotations,
	setAnnotationsPreparing,
	setRegionMarker,
	stageAnnotations,
	useSiteAnnotations,
	type PreviewAnnotation,
	type SiteAnnotations,
} from './store';
import styles from './style.module.css';
import type { ComposerImageAttachment } from '@studio/agent/protocol/composer-attachments';

export interface AnnotationAnchor {
	left: number;
	top: number;
	origin?: { left: number; top: number; scaleX?: number; scaleY?: number };
}

interface AnnotationOverlayProps {
	textOnly?: boolean;
	directSendOnly?: boolean;
	reservedImage?: ComposerImageAttachment;
	sendDisabled?: boolean;
	toolsRef?: RefObject< HTMLDivElement | null >;
	siteId: string;
	// Where the open note's editor hangs, in the overlay's coordinates.
	anchor: AnnotationAnchor | null;
	// Sends the notes (all of them with the chat draft, or just `noteIds`).
	onSend: ( noteIds?: string[] ) => void;
	onEscape?: () => boolean;
}

const EDGE = 8;
const CORNER_OFFSET = 8;
/** The note editor drawn over an annotated preview. */
export function AnnotationOverlay( {
	directSendOnly = false,
	textOnly = false,
	reservedImage,
	sendDisabled = false,
	siteId,
	anchor,
	toolsRef,
	onSend,
	onEscape,
}: AnnotationOverlayProps ) {
	const annotations = useSiteAnnotations( siteId );
	const { active, notes, editingId, confirmingDiscard } = annotations;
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
			if ( event.repeat || event.isComposing ) return;
			if ( getSiteAnnotations( siteId ).confirmingDiscard || ! onEscape?.() ) {
				escapeAnnotations( siteId );
			}
		};
		document.addEventListener( 'keydown', onKeyDown );
		return () => document.removeEventListener( 'keydown', onKeyDown );
	}, [ active, siteId, onEscape ] );

	return (
		<div className={ styles.overlay } data-annotation-overlay>
			{ active && note && anchor ? (
				<NoteEditor
					key={ note.id }
					directSendOnly={ directSendOnly }
					textOnly={ textOnly }
					reservedImage={ reservedImage }
					sendDisabled={ sendDisabled }
					toolsRef={ toolsRef }
					siteId={ siteId }
					note={ note }
					anchor={ anchor }
					busy={ busy }
					confirmingDiscard={ confirmingDiscard }
					onSend={ onSend }
				/>
			) : null }
		</div>
	);
}

function NoteEditor( {
	reservedImage,
	sendDisabled,
	directSendOnly,
	textOnly,
	toolsRef,
	siteId,
	note,
	anchor,
	busy,
	confirmingDiscard,
	onSend,
}: {
	directSendOnly: boolean;
	textOnly: boolean;
	reservedImage?: ComposerImageAttachment;
	sendDisabled: boolean;
	siteId: string;
	toolsRef?: AnnotationOverlayProps[ 'toolsRef' ];
	note: PreviewAnnotation;
	anchor: AnnotationAnchor;
	busy: boolean;
	confirmingDiscard?: SiteAnnotations[ 'confirmingDiscard' ];
	onSend: ( noteIds?: string[] ) => void;
} ) {
	const [ editorNode, setEditorNode ] = useState< HTMLDivElement | null >( null );
	const textareaRef = useRef< HTMLTextAreaElement | null >( null );
	const [ queuedImages, setQueuedImages ] = useState< File[] >( [] );
	const editorBusy = busy || queuedImages.length > 0;
	const isRegion = note.kind === 'region';
	const areaCount = note.regions?.length ?? 1;
	const shake = useCallback( () => {
		if ( ! editorNode ) return;
		editorNode.setAttribute( 'data-feedback', 'shake' );
		for ( const animation of editorNode.getAnimations?.() ?? [] ) {
			if ( animation instanceof CSSAnimation ) animation.currentTime = 0;
		}
	}, [ editorNode ] );
	useEffect( () => {
		if ( confirmingDiscard ) shake();
	}, [ confirmingDiscard, shake ] );
	const isConfirmingDiscard = Boolean( confirmingDiscard );
	useLayoutEffect( () => {
		textareaRef.current?.focus( { preventScroll: true } );
	}, [ isConfirmingDiscard, areaCount ] );
	useLayoutEffect( () => {
		const textarea = textareaRef.current;
		if ( ! textarea ) return;
		const end = textarea.value.length;
		textarea.setSelectionRange( end, end );
	}, [] );
	const [ position, setPosition ] = useState< { left: number; top: number; maxHeight?: number } >( {
		left: EDGE,
		top: EDGE,
	} );
	const {
		attachments,
		addFiles,
		removeAttachment,
		error: attachmentError,
		setError: setAttachmentError,
	} = useComposerAttachments(
		isRegion
			? note.images.filter( ( image ) => ! isAnnotationCapture( note, image.id ) )
			: note.images,
		{ onError: shake }
	);
	const regionCaptures = isRegion
		? note.images.filter( ( image ) => isAnnotationCapture( note, image.id ) )
		: [];
	const visibleAttachments =
		note.kind === 'drawing' ? attachments.slice( 1 ) : [ ...regionCaptures, ...attachments ];
	const addImages = useCallback(
		( files: FileList | File[] ) => {
			const list = Array.from( files );
			if ( list.some( ( file ) => ! isStudioChatImageMimeType( file.type ) ) ) {
				setAttachmentError( __( 'Only PNG, JPEG, GIF, and WebP images can be attached' ) );
				return;
			}
			if ( list.length ) setQueuedImages( ( queued ) => [ ...queued, ...list ] );
		},
		[ setAttachmentError ]
	);
	const isDragging = useFileDrop( textOnly ? null : editorNode, addImages );

	useEffect( () => {
		const current = getSiteAnnotations( siteId ).notes.find( ( item ) => item.id === note.id );
		if ( ! current ) return;
		const captures = isRegion
			? current.images.filter( ( image ) => isAnnotationCapture( current, image.id ) )
			: [];
		const references = current.images.filter(
			( image ) => ! isRegion || ! isAnnotationCapture( current, image.id )
		);
		if (
			references.length === attachments.length &&
			references.every( ( image, index ) => image.id === attachments[ index ].id )
		)
			return;
		changeAnnotation( siteId, note.id, {
			images: [ ...captures, ...( attachments as ComposerImageAttachment[] ) ],
		} );
	}, [ attachments, isRegion, note.id, siteId ] );

	useEffect( () => {
		if ( busy || ! queuedImages.length ) return;
		const current = getSiteAnnotations( siteId );
		if ( isAnnotationsBusy( current ) ) return;
		const otherImages = current.notes.flatMap( ( item ) =>
			item.id === note.id
				? item.images.filter( ( image ) => isRegion && isAnnotationCapture( item, image.id ) )
				: item.images
		);
		if ( reservedImage ) otherImages.push( reservedImage );
		setAnnotationsPreparing( siteId, true );
		setQueuedImages( ( queued ) => queued.slice( queuedImages.length ) );
		void addFiles( queuedImages, otherImages ).finally( () =>
			setAnnotationsPreparing( siteId, false )
		);
	}, [ addFiles, busy, isRegion, note.id, queuedImages, siteId, reservedImage ] );

	const removeImage = ( id: string ) => {
		if ( ! isRegion || ! isAnnotationCapture( note, id ) ) {
			removeAttachment( id );
			return;
		}
		const regions = note.regions?.filter( ( region ) => region.imageId !== id );
		changeAnnotation( siteId, note.id, {
			regions: regions && regions.length > 1 ? regions : undefined,
			images: note.images.filter( ( image ) => image.id !== id ),
		} );
	};

	const needsFullEditor = Boolean( attachmentError || confirmingDiscard );
	useLayoutEffect( () => {
		const editor = editorNode;
		const container = editor?.parentElement;
		if ( ! editor || ! container ) return;
		const tools = isRegion ? toolsRef?.current : null;
		const regions = isRegion
			? getRegionBounds( anchor.origin, note.documentRect, note.regions )
			: [];
		const markerPosition = () => {
			const desiredLeft =
				anchor.left + CORNER_OFFSET + editor.offsetWidth <= container.clientWidth - EDGE
					? anchor.left + CORNER_OFFSET
					: anchor.left - CORNER_OFFSET - editor.offsetWidth;
			const left = Math.max(
				EDGE,
				Math.min( desiredLeft, container.clientWidth - editor.offsetWidth - EDGE )
			);
			const markerOffset = left === desiredLeft ? CORNER_OFFSET : 22;
			const height = Math.max( editor.offsetHeight, editor.scrollHeight );
			const below = Math.max( 0, container.clientHeight - EDGE - anchor.top - markerOffset );
			const above = Math.max( 0, anchor.top - markerOffset - EDGE );
			const placeBelow = height <= below || ( height > above && below >= above );
			const maxHeight = placeBelow ? below : above;
			const top = placeBelow
				? anchor.top + markerOffset
				: anchor.top - markerOffset - Math.min( height, maxHeight );
			return { left, top, maxHeight };
		};
		const measure = () => {
			const layout =
				regionEditorPosition( anchor, regions, editor, container, tools, needsFullEditor ) ??
				markerPosition();
			if ( isRegion ) {
				setRegionMarker(
					siteId,
					note.id,
					closestRegionCorner( anchor.origin, regions, layout, editor, container )
				);
			}
			const { left, top, maxHeight } = layout;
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
		if ( tools ) {
			observer.observe( tools );
			tools.addEventListener( 'transitionend', measure );
		}
		return () => {
			observer.disconnect();
			tools?.removeEventListener( 'transitionend', measure );
		};
	}, [
		anchor,
		editorNode,
		isRegion,
		note.id,
		note.documentRect,
		note.regions,
		siteId,
		toolsRef,
		needsFullEditor,
	] );

	// The note can come from a chat that takes images.
	const unsendableImages = textOnly && note.images.length > 0;
	const hasContent = textOnly
		? !! note.comment.trim() && ! unsendableImages
		: hasAnnotationContent( note );
	const { data: preferences } = useUserPreferences();
	const batchByDefault = preferences?.batchAnnotations ?? true;
	const shouldBatch = ( modified: boolean ) => ! directSendOnly && batchByDefault !== modified;
	const batchNotes = shouldBatch( usePrimaryModifier() );
	const submit = ( event: KeyboardEvent | MouseEvent ) => {
		if ( sendDisabled || ! hasContent || editorBusy || confirmingDiscard ) return;
		if ( shouldBatch( matchesShortcutModifiers( event ) ) )
			stageAnnotations( siteId, [ note.id ], true );
		else onSend( [ note.id ] );
		closeAnnotationEditor( siteId );
	};

	return (
		<div
			ref={ setEditorNode }
			data-annotation-editor
			data-compact={
				( isRegion &&
					! needsFullEditor &&
					position.maxHeight !== undefined &&
					position.maxHeight < REGION_EDITOR_HEIGHT ) ||
				undefined
			}
			role="group"
			aria-label={ __( 'Annotation' ) }
			className={ styles.editor }
			onAnimationEnd={ ( event ) => {
				if ( event.target === event.currentTarget ) delete event.currentTarget.dataset.feedback;
			} }
			style={ position }
		>
			{ confirmingDiscard && (
				<VisuallyHidden role="alert">{ __( 'Discard this annotation?' ) }</VisuallyHidden>
			) }
			{ isDragging ? <DropOverlay>{ __( 'Drop to attach' ) }</DropOverlay> : null }
			{ visibleAttachments.length ? (
				<ul className={ styles.images } aria-label={ __( 'Attachments' ) }>
					{ visibleAttachments.map( ( attachment, index ) => (
						<li key={ attachment.id } className={ styles.image }>
							<img
								src={ getComposerAttachmentImageSrc( attachment ) ?? undefined }
								alt={
									note.regions && index < regionCaptures.length
										? sprintf(
												/* translators: %d: the selected area's number in the annotation. */
												__( 'Selected area %d' ),
												index + 1
										  )
										: attachment.name
								}
							/>
							{ ! isRegion || attachment.id !== note.capturedImageId ? (
								<AttachmentRemoveButton
									label={
										isRegion && isAnnotationCapture( note, attachment.id )
											? __( 'Remove selected area' )
											: __( 'Remove attachment' )
									}
									disabled={ editorBusy }
									onClick={ () => removeImage( attachment.id ) }
								/>
							) : null }
						</li>
					) ) }
				</ul>
			) : null }
			{ ( attachmentError || unsendableImages ) && (
				<FieldError className={ styles.error }>
					{ attachmentError ?? __( 'Images can’t be sent here' ) }
				</FieldError>
			) }
			<div className={ styles.composer }>
				<Textarea
					className={ styles.input }
					ref={ textareaRef }
					rows={ 1 }
					maxLength={ 10000 }
					variant="group"
					aria-label={ __( 'Describe the change' ) }
					placeholder={ __( 'Describe the change' ) }
					value={ note.comment }
					onChange={ ( event ) =>
						changeAnnotation( siteId, note.id, { comment: event.target.value } )
					}
					onPaste={ ( event ) => {
						if ( textOnly ) return;
						const files = getComposerClipboardFiles( event.clipboardData );
						if ( files.length ) {
							event.preventDefault();
							addImages( files );
						}
					} }
					onKeyDown={ ( event ) => {
						if ( isImeComposing( event ) || event.key !== 'Enter' || event.shiftKey ) return;
						event.preventDefault();
						submit( event.nativeEvent );
					} }
				/>
				{ confirmingDiscard ? (
					<div className={ styles.discardActions }>
						<Button shape="round" onClick={ () => cancelAnnotationDiscard( siteId ) }>
							{ __( 'Cancel' ) }
						</Button>
						<Button
							shape="round"
							variant="destructive"
							disabled={ editorBusy }
							onClick={ () => removeAnnotations( siteId, [ note.id ] ) }
						>
							{ __( 'Discard' ) }
						</Button>
					</div>
				) : (
					<Tooltip>
						<TooltipTrigger
							render={
								<IconButton
									variant="accent"
									icon={ batchNotes ? <CheckIcon /> : <ArrowUpIcon /> }
									tooltip={ false }
									focusableWhenDisabled={ false }
									shape="round"
									label={ batchNotes ? __( 'Add annotation to batch' ) : __( 'Send annotation' ) }
									disabled={ sendDisabled || ! hasContent || editorBusy }
									onClick={ ( event ) => submit( event.nativeEvent ) }
								/>
							}
						/>
						<TooltipShortcutContent
							shortcuts={
								directSendOnly
									? [ { label: __( 'Send' ), shortcut: '↵' } ]
									: [
											{ label: batchByDefault ? __( 'Add' ) : __( 'Send' ), shortcut: '↵' },
											{
												label: batchByDefault ? __( 'Send' ) : __( 'Add' ),
												shortcut: displayShortcut.primary( '↵' ),
											},
									  ]
							}
						/>
					</Tooltip>
				) }
			</div>
		</div>
	);
}
