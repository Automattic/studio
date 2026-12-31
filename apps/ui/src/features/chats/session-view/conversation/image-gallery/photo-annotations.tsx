import type { ReplyImage } from '@/data/image-reply';
import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import {
	AnnotationOverlay,
	AnnotationTools,
	discardAnnotations,
	isAnnotationsBusy,
	requestAnnotationSend,
	useSiteAnnotations,
} from '@/features/annotations';
import { AnnotationFrame, useAnnotationTools, usePreviewAnnotations } from '@/features/sites';
import styles from './style.module.css';

export function PhotoAnnotations( {
	scope,
	artwork,
	photo,
	sendDisabled,
	src,
}: {
	scope: string;
	artwork: RefObject< HTMLButtonElement | null >;
	photo: ReplyImage;
	sendDisabled: boolean;
	src: string;
} ) {
	const annotations = useSiteAnnotations( scope );
	const viewportRef = useRef< HTMLDivElement >( null );
	const tools = useRef< HTMLDivElement >( null );
	const [ bounds, setBounds ] = useState< {
		left: number;
		top: number;
		width: number;
		height: number;
	} >();
	const preview = usePreviewAnnotations( {
		siteId: scope,
		surfaceKey: 'photo',
		canAnnotateSurface: true,
		viewportRef,
		onSendAnnotations: ( siteId, noteIds ) => requestAnnotationSend( { siteId, noteIds } ),
	} );
	const actions = useAnnotationTools( {
		siteId: scope,
		enabled: true,
		viewportRef,
		surfaceKey: 'photo',
		onPick: preview.handleAnnotationPick,
		reservedImage: photo,
	} );
	useLayoutEffect( () => {
		const root = viewportRef.current,
			photo = artwork.current;
		if ( ! photo || ! root ) return;
		const measure = () => {
			const image = photo.getBoundingClientRect(),
				box = root.getBoundingClientRect();
			setBounds( {
				left: image.x - box.x,
				top: image.y - box.y,
				width: image.width,
				height: image.height,
			} );
		};
		const observer = new ResizeObserver( measure );
		if ( root.parentElement ) observer.observe( root.parentElement );
		observer.observe( photo );
		measure();
		return () => observer.disconnect();
	}, [ artwork ] );
	const editing = annotations.notes.find( ( note ) => note.id === annotations.editingId );
	const anchor = preview.annotationAnchor;
	const scale = bounds && editing?.viewport ? bounds.width / editing.viewport.width : 1;
	return (
		<div
			ref={ viewportRef }
			className={ styles.annotationLayer }
			style={ bounds ? { height: bounds.top + bounds.height } : undefined }
		>
			{ bounds && (
				<div className={ styles.photoFrame } style={ bounds }>
					<AnnotationFrame
						photo
						siteId={ scope }
						active
						tool={ actions.tool }
						path={ 'chat-image:' + photo.name }
						clearSelection={ actions.clearSelection }
						onInspectorEvent={ ( event ) => {
							if ( event.type === 'selection' || event.type === 'annotation-tool' )
								actions.handleEvent( event );
							else if ( event.type !== 'browser-command' ) preview.handleAnnotationEvent( event );
						} }
					>
						<img
							src={ src }
							alt={ photo.name }
							draggable={ false }
							style={ { display: 'block', width: '100%', height: '100%' } }
						/>
					</AnnotationFrame>
				</div>
			) }
			{ bounds && (
				<AnnotationTools
					ref={ tools }
					visible
					pageTools
					{ ...actions.controls }
					disabled={ isAnnotationsBusy( annotations ) }
					onDiscard={ () => discardAnnotations( scope ) }
				/>
			) }
			<AnnotationOverlay
				directSendOnly
				reservedImage={ photo }
				sendDisabled={ sendDisabled }
				siteId={ scope }
				anchor={
					anchor?.origin
						? { ...anchor, origin: { ...anchor.origin, scaleX: scale, scaleY: scale } }
						: anchor
				}
				toolsRef={ tools }
				onEscape={ actions.escapeDraft }
				onSend={ preview.sendAnnotations }
			/>
		</div>
	);
}
