import {
	STUDIO_CHAT_MAX_IMAGES,
	validateStudioChatImages,
} from '@studio/agent/protocol/chat-images';
import {
	isSameRegionDocument,
	type InspectorSelection,
} from '@studio/agent/protocol/inspector/selection';
import {
	getAnnotationToolShortcut,
	type AnnotationTool,
} from '@studio/agent/protocol/inspector/shortcuts';
import { __, sprintf } from '@wordpress/i18n';
import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import {
	canPickAnnotation,
	changeAnnotation,
	closeAnnotationEditor,
	getSiteAnnotations,
	hasAnnotationContent,
	isAnnotationCapture,
	isAnnotationsBusy,
	setAnnotationsPreparing,
	useSiteAnnotations,
} from '@/features/annotations';
import { isDialogOpen, isTextEntry } from '@/lib/keyboard';
import { captureDesignSelection } from '../design-system-view/capture';
import { captureFrameSelection } from './preview-surface/frame-capture';
import { getWebviewContentsId, type WebviewTag } from './preview-surface/webview';
import { toSurfaceAnchor, type usePreviewAnnotations } from './use-preview-annotations';
import type { ComposerImageAttachment } from '@studio/agent/protocol/composer-attachments';
import type { InspectorEvent } from '@studio/agent/protocol/inspector/page-script';

export function useAnnotationTools( {
	siteId,
	enabled,
	viewportRef,
	surfaceKey,
	onPick,
	reservedImage,
}: {
	reservedImage?: ComposerImageAttachment;
	siteId: string;
	enabled: boolean;
	surfaceKey: string;
	viewportRef: RefObject< HTMLDivElement | null >;
	onPick: ReturnType< typeof usePreviewAnnotations >[ 'handleAnnotationPick' ];
} ) {
	const connector = useConnector();
	const annotations = useSiteAnnotations( siteId );
	const [ tool, setTool ] = useState< AnnotationTool >( 'select' );
	const drawing = tool === 'draw';
	const [ draft, setDraft ] = useState< InspectorSelection | null >( null );
	const [ failed, setFailed ] = useState( false );
	const [ capturePending, setCapturePending ] = useState( false );
	const [ clearSelection, setClearSelection ] = useState< string >();
	const draftRef = useRef( draft );
	const generation = useRef( 0 );
	const capturing = useRef( false );
	const updateDraft = useCallback( ( next: InspectorSelection | null ) => {
		draftRef.current = next;
		setDraft( next );
		setFailed( false );
	}, [] );
	const clear = useCallback(
		( selectionId = draftRef.current?.id ) => {
			updateDraft( null );
			if ( selectionId ) setClearSelection( selectionId );
		},
		[ updateDraft ]
	);
	useEffect( () => {
		const currentGeneration = ++generation.current;
		if ( ! enabled || ! annotations.active ) {
			if ( ! annotations.active ) setTool( 'select' );
			if ( draftRef.current ) clear();
		}
		return () => {
			generation.current = currentGeneration + 1;
			if ( draftRef.current ) clear();
		};
	}, [ enabled, annotations.active, siteId, clear, surfaceKey ] );

	const capture = useCallback(
		async ( selection: InspectorSelection, nextTool?: AnnotationTool ) => {
			const current = getSiteAnnotations( siteId );
			if ( ! enabled || ! current.active || capturing.current ) return;
			const editId = selection.addsTo ?? selection.replaces;
			const editingNote =
				editId && editId === current.editingId
					? current.notes.find(
							( note ) =>
								note.id === editId &&
								( selection.addsTo
									? isSameRegionDocument( note.url, selection.target.url )
									: note.url === selection.target.url )
					  )
					: undefined;
			const addingTo = selection.addsTo && editingNote?.kind === 'region' ? editingNote : undefined;
			const originalArea =
				addingTo?.documentRect && addingTo.viewport && addingTo.capturedImageId
					? {
							documentRect: addingTo.documentRect,
							viewport: addingTo.viewport,
							imageId: addingTo.capturedImageId,
							designToken: addingTo.designToken,
							nearbyText: addingTo.nearbyText,
					  }
					: undefined;
			const replacement =
				selection.replaces && editingNote?.kind === 'drawing' && editingNote.drawing?.originalStroke
					? editingNote
					: undefined;
			if (
				( selection.addsTo &&
					( ! originalArea || current.confirmingDiscard || isAnnotationsBusy( current ) ) ) ||
				( selection.replaces && ! replacement )
			) {
				clear( selection.id );
				return;
			}
			if ( ! replacement && ! addingTo && ! canPickAnnotation( siteId ) ) {
				setFailed( true );
				return;
			}
			const otherImages = [
				...( reservedImage ? [ reservedImage ] : [] ),
				...current.notes
					.filter(
						( note ) =>
							note.id !== replacement?.id &&
							( note.id === addingTo?.id || hasAnnotationContent( note ) )
					)
					.flatMap( ( note ) => note.images ),
				...( replacement?.images.slice( 1 ) ?? [] ),
			];
			if ( otherImages.length >= STUDIO_CHAT_MAX_IMAGES ) {
				if ( addingTo ) clear( selection.id );
				else setFailed( true );
				toast.error(
					sprintf( __( 'You can attach up to %d images per message' ), STUDIO_CHAT_MAX_IMAGES )
				);
				return;
			}
			const surface = viewportRef.current?.querySelector< HTMLElement >(
				surfaceKey === 'design' ? '[data-design-annotation-frame]' : '[data-annotation-surface]'
			);
			if ( ! surface ) return;
			const attempt = generation.current;
			capturing.current = true;
			setCapturePending( true );
			setFailed( false );
			setAnnotationsPreparing( siteId, true );
			try {
				const image =
					surface instanceof HTMLIFrameElement
						? surface.dataset.annotationSurface === 'frame'
							? await captureFrameSelection( surface, selection )
							: await captureDesignSelection( surface, selection )
						: await connector.captureAnnotationRegion!( {
								guestId: getWebviewContentsId( surface as WebviewTag ),
								selection,
						  } );
				if ( generation.current !== attempt || draftRef.current?.id !== selection.id ) return;
				validateStudioChatImages( [ ...otherImages, image ] );
				setAnnotationsPreparing( siteId, false );
				let id: string | null;
				if ( editingNote ) {
					const latest = getSiteAnnotations( siteId );
					const note = latest.notes.find( ( note ) => note.id === editingNote.id );
					if ( ! note || latest.editingId !== note.id ) {
						clear( selection.id );
						return;
					}
					const { documentRect, viewport, designToken, nearbyText } = selection.target;
					changeAnnotation(
						siteId,
						note.id,
						originalArea
							? {
									regions: [
										...( note.regions ?? [ originalArea ] ),
										{ documentRect, viewport, designToken, nearbyText, imageId: image.id },
									],
									images: [
										...note.images.filter( ( item ) => isAnnotationCapture( note, item.id ) ),
										{ ...image, kind: 'image' },
										...note.images.filter( ( item ) => ! isAnnotationCapture( note, item.id ) ),
									],
							  }
							: {
									drawing: selection.drawing,
									capturedImageId: image.id,
									documentRect,
									viewport,
									images: [ { ...image, kind: 'image' }, ...note.images.slice( 1 ) ],
							  }
					);
					id = note.id;
				} else {
					const box = surface.getBoundingClientRect();
					const scaleX = box.width / selection.target.viewport.width;
					const scaleY = box.height / selection.target.viewport.height;
					id = onPick(
						selection.target,
						toSurfaceAnchor(
							{
								left: selection.rect.left + selection.rect.width,
								top: selection.rect.top,
								origin: { left: -selection.scroll.left, top: -selection.scroll.top },
							},
							box,
							scaleX,
							scaleY
						),
						{
							images: [ { ...image, kind: 'image' } ],
							...( selection.drawing ? { drawing: selection.drawing } : {} ),
						}
					);
				}
				if ( id ) {
					clear( selection.id );
					if ( nextTool ) setTool( nextTool );
				}
			} catch {
				if ( generation.current !== attempt || draftRef.current?.id !== selection.id ) return;
				if ( addingTo ) clear( selection.id );
				else setFailed( true );
				toast.error( __( 'Couldn’t capture the selected area' ) );
			} finally {
				capturing.current = false;
				setCapturePending( false );
				setAnnotationsPreparing( siteId, false );
			}
		},
		[ clear, connector, enabled, onPick, siteId, viewportRef, surfaceKey, reservedImage ]
	);
	useEffect( () => {
		if ( enabled && annotations.active && draft && ! capturePending && ! failed )
			void capture( draft );
	}, [ enabled, annotations.active, draft, capturePending, failed, capture ] );
	const selectTool = useCallback(
		( next: AnnotationTool ) => {
			const current = getSiteAnnotations( siteId );
			if (
				! enabled ||
				! current.active ||
				capturing.current ||
				isAnnotationsBusy( current ) ||
				next === tool
			)
				return;
			if ( draftRef.current ) {
				void capture( draftRef.current, next );
				return;
			}
			if ( ! canPickAnnotation( siteId ) ) return;
			closeAnnotationEditor( siteId );
			setTool( next );
		},
		[ capture, enabled, siteId, tool ]
	);
	useEffect( () => {
		if ( ! enabled || ! annotations.active ) return;
		const handleKeyDown = ( event: KeyboardEvent ) => {
			const next = getAnnotationToolShortcut( event );
			const target = event.composedPath()[ 0 ] ?? event.target;
			const inPhoto =
				surfaceKey === 'photo' && viewportRef.current?.closest( '[role="dialog"][data-open]' );
			if (
				! next ||
				isTextEntry( target ) ||
				( ! inPhoto && isDialogOpen() ) ||
				( target instanceof Element &&
					target.closest(
						inPhoto
							? '[role="menu"], [role="listbox"]'
							: '[role="menu"], [role="listbox"], [role="dialog"]'
					) )
			)
				return;
			event.preventDefault();
			event.stopPropagation();
			selectTool( next );
		};
		document.addEventListener( 'keydown', handleKeyDown );
		return () => document.removeEventListener( 'keydown', handleKeyDown );
	}, [ annotations.active, enabled, selectTool, surfaceKey, viewportRef ] );
	const handleEvent = useCallback(
		( event: Extract< InspectorEvent, { type: 'selection' | 'annotation-tool' } > ) => {
			if ( ! enabled ) return;
			if ( event.type === 'annotation-tool' ) selectTool( event.tool );
			else updateDraft( event.selection );
		},
		[ enabled, selectTool, updateDraft ]
	);
	const escapeDraft = () => {
		if ( ! draftRef.current ) return false;
		if ( ! capturing.current ) clear();
		return true;
	};
	return {
		tool,
		clearSelection,
		handleEvent,
		escapeDraft,
		controls: {
			drawing,
			onToggle: () => selectTool( drawing ? 'select' : 'draw' ),
		},
	};
}
