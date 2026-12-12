import { STUDIO_CHAT_MAX_FILES } from '@studio/agent/protocol/chat-files';
import {
	STUDIO_CHAT_MAX_IMAGES,
	isStudioChatImageMimeType,
} from '@studio/agent/protocol/chat-images';
import {
	getComposerClipboardFiles,
	mergeComposerAttachments,
	prepareComposerAttachments,
	toComposerSendAttachments,
	type ComposerAttachment,
	type ComposerSendAttachments,
} from '@studio/agent/protocol/composer-attachments';
import { __, sprintf } from '@wordpress/i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useConnector } from '@/data/core';
import {
	getDroppedImageName,
	getDroppedImageSource,
	readDroppedDataImage,
} from './browser-image-drop';

export { toComposerSendAttachments };
export type { ComposerAttachment, ComposerSendAttachments };

export function useComposerAttachments(
	initialAttachments: ComposerAttachment[] = [],
	onError?: () => void
) {
	const connector = useConnector();
	const [ pendingAttachments, setPendingAttachments ] = useState( 0 );
	const [ error, setErrorMessage ] = useState< string | null >( null );
	const setError = useCallback(
		( message: string | null ) => {
			setErrorMessage( message );
			if ( message ) onError?.();
		},
		[ onError ]
	);
	const [ attachments, setAttachments ] = useState< ComposerAttachment[] >( initialAttachments );
	const attachmentsRef = useRef< ComposerAttachment[] >( initialAttachments );

	const setTrackedAttachments = useCallback( ( next: ComposerAttachment[] ) => {
		attachmentsRef.current = next;
		setAttachments( next );
	}, [] );

	const removeAttachment = useCallback(
		( id: string ) => {
			setError( null );
			setAttachments( ( current ) => {
				const next = current.filter( ( item ) => item.id !== id );
				attachmentsRef.current = next;
				return next;
			} );
		},
		[ setError ]
	);

	const restore = useCallback(
		(
			items: ComposerAttachment[] | ( ( current: ComposerAttachment[] ) => ComposerAttachment[] )
		) => {
			setError( null );
			setTrackedAttachments(
				typeof items === 'function' ? items( attachmentsRef.current ) : items
			);
		},
		[ setError, setTrackedAttachments ]
	);

	const trackAttachment = useCallback( async ( attach: () => Promise< void > ) => {
		setPendingAttachments( ( count ) => count + 1 );
		try {
			await attach();
		} finally {
			setPendingAttachments( ( count ) => count - 1 );
		}
	}, [] );

	// `reserved` attachments travel in the same message from elsewhere, so they
	// count against the limits without joining this list.
	const attachFiles = useCallback(
		async ( incoming: FileList | File[], reserved: ComposerAttachment[] = [] ) => {
			const messages = {
				imageTooLarge: __( 'Images must be 5 MB or smaller' ),
				imageReadFailed: __( 'Failed to read the attached image' ),
				fileAttachFailed: __( 'This file could not be attached' ),
				maxImages: sprintf(
					/* translators: %d: maximum number of images. */
					__( 'You can attach up to %d images per message' ),
					STUDIO_CHAT_MAX_IMAGES
				),
				totalImagesTooLarge: __( 'Attached images are too large to send together' ),
				maxFiles: sprintf(
					/* translators: %d: maximum number of files. */
					__( 'You can attach up to %d files' ),
					STUDIO_CHAT_MAX_FILES
				),
			};

			const prepared = await prepareComposerAttachments( Array.from( incoming ), {
				resolveFilePath: ( file ) => connector.getFilePath( file ),
				messages,
				existingAttachments: [ ...reserved, ...attachmentsRef.current ],
			} );
			if ( prepared.attachments.length === 0 ) {
				if ( prepared.error ) setError( prepared.error );
				return;
			}

			const merged = mergeComposerAttachments(
				[ ...reserved, ...attachmentsRef.current ],
				prepared.attachments,
				messages
			);
			setError( merged.error ?? prepared.error ?? null );
			setTrackedAttachments( merged.attachments.slice( reserved.length ) );
		},
		[ connector, setError, setTrackedAttachments ]
	);

	const addFiles = useCallback(
		( incoming: FileList | File[], reserved?: ComposerAttachment[] ) =>
			incoming.length > 0
				? trackAttachment( () => attachFiles( incoming, reserved ) )
				: Promise.resolve(),
		[ attachFiles, trackAttachment ]
	);

	const onPaste = useCallback(
		( event: React.ClipboardEvent ) => {
			const files = getComposerClipboardFiles( event.clipboardData );
			if ( files.length === 0 ) {
				return;
			}
			event.preventDefault();
			void addFiles( files );
		},
		[ addFiles ]
	);

	const addDroppedImage = useCallback(
		( source: string ) =>
			trackAttachment( async () => {
				try {
					const image = /^data:/i.test( source )
						? readDroppedDataImage( source )
						: /^https?:\/\//i.test( source )
						? await connector.downloadChatImage?.( source )
						: null;
					if ( image === 'too-large' ) {
						setError( __( 'Images must be 5 MB or smaller' ) );
						return;
					}
					if ( ! image?.size || ! isStudioChatImageMimeType( image.type ) ) {
						setError( __( 'Failed to read the attached image' ) );
						return;
					}
					await attachFiles( [
						new File( [ image ], getDroppedImageName( source, image.type ), { type: image.type } ),
					] );
				} catch {
					setError( __( 'Failed to read the attached image' ) );
				}
			} ),
		[ attachFiles, connector, setError, trackAttachment ]
	);

	return {
		error,
		setError,
		attachments,
		addFiles,
		pendingAttachments,
		addDroppedImage: connector.downloadChatImage ? addDroppedImage : undefined,
		removeAttachment,
		restore,
		pasteHandlers: { onPaste },
	};
}

export function useFileDrop(
	target: HTMLElement | null,
	onFiles: ( files: FileList, transfer: DataTransfer ) => void,
	canDrop?: ( transfer: DataTransfer ) => boolean
) {
	return useAttachmentDrop( target, { onFiles, canDrop } );
}

export function useComposerDrop(
	target: HTMLElement | null,
	{
		addFiles,
		addDroppedImage,
		onDrop,
	}: Pick< ReturnType< typeof useComposerAttachments >, 'addFiles' | 'addDroppedImage' > & {
		onDrop?: () => void;
	}
) {
	const onFiles = useCallback(
		( files: FileList ) => {
			void addFiles( files );
			onDrop?.();
		},
		[ addFiles, onDrop ]
	);
	const onBrowserImage = useCallback(
		( source: string ) => {
			void addDroppedImage?.( source );
			onDrop?.();
		},
		[ addDroppedImage, onDrop ]
	);
	return useAttachmentDrop( target, {
		onFiles,
		onBrowserImage: addDroppedImage ? onBrowserImage : undefined,
	} );
}

// The depth count keeps feedback steady while the pointer crosses child elements.
function useAttachmentDrop(
	target: HTMLElement | null,
	{
		onFiles,
		canDrop,
		onBrowserImage,
	}: {
		onFiles: ( files: FileList, transfer: DataTransfer ) => void;
		canDrop?: ( transfer: DataTransfer ) => boolean;
		onBrowserImage?: ( source: string ) => void;
	}
) {
	const [ isDragging, setIsDragging ] = useState( false );

	useEffect( () => {
		if ( ! target ) {
			return;
		}
		let depth = 0;
		let isAllowed = true;
		const reset = () => {
			depth = 0;
			isAllowed = true;
			setIsDragging( false );
		};
		const onWindowKeyDown = ( event: KeyboardEvent ) => {
			if ( event.key === 'Escape' ) {
				reset();
			}
		};
		const hasFiles = ( event: DragEvent ) =>
			Array.from( event.dataTransfer?.types ?? [] ).includes( 'Files' );
		const hasBrowserImageTypes = ( event: DragEvent ) =>
			onBrowserImage &&
			Array.from( event.dataTransfer?.types ?? [] ).some(
				( type ) => type === 'text/html' || type === 'text/uri-list'
			);
		const isAttachmentDrag = ( event: DragEvent ) =>
			hasFiles( event ) || hasBrowserImageTypes( event );
		const onDragEnter = ( event: DragEvent ) => {
			if ( isAttachmentDrag( event ) ) {
				event.stopPropagation();
				if ( depth === 0 && event.dataTransfer ) {
					isAllowed = canDrop?.( event.dataTransfer ) ?? true;
				}
				depth += 1;
				setIsDragging( isAllowed );
			}
		};
		const onDragOver = ( event: DragEvent ) => {
			if ( isAttachmentDrag( event ) ) {
				event.stopPropagation();
				event.preventDefault();
				if ( ! isAllowed && event.dataTransfer ) event.dataTransfer.dropEffect = 'none';
			}
		};
		const onDragLeave = ( event: DragEvent ) => {
			if ( isAttachmentDrag( event ) ) {
				event.stopPropagation();
				depth = Math.max( 0, depth - 1 );
				setIsDragging( isAllowed && depth > 0 );
			}
		};
		const onImageDrop = ( event: DragEvent ) => {
			const transfer = event.dataTransfer;
			if (
				! onBrowserImage ||
				! transfer ||
				transfer.files?.length ||
				! hasBrowserImageTypes( event )
			) {
				return;
			}
			reset();
			const image = getDroppedImageSource( transfer );
			if ( ! image ) return;
			event.preventDefault();
			event.stopPropagation();
			onBrowserImage( image );
		};
		const onDrop = ( event: DragEvent ) => {
			if ( ! hasFiles( event ) ) return;
			event.preventDefault();
			event.stopPropagation();
			reset();
			const transfer = event.dataTransfer;
			if ( transfer?.files?.length && ( canDrop?.( transfer ) ?? true ) ) {
				onFiles( transfer.files, transfer );
			}
		};
		const listeners = {
			dragenter: onDragEnter,
			dragover: onDragOver,
			dragleave: onDragLeave,
			drop: onDrop,
		};
		const windowListeners = { drop: reset, dragend: reset, blur: reset, keydown: onWindowKeyDown };
		for ( const [ type, listener ] of Object.entries( listeners ) ) {
			target.addEventListener( type, listener as EventListener );
		}
		// Catch browser images before an editor inserts the dragged URL as text.
		target.addEventListener( 'drop', onImageDrop, true );
		for ( const [ type, listener ] of Object.entries( windowListeners ) ) {
			window.addEventListener( type, listener as EventListener );
		}
		return () => {
			target.removeEventListener( 'drop', onImageDrop, true );
			for ( const [ type, listener ] of Object.entries( listeners ) ) {
				target.removeEventListener( type, listener as EventListener );
			}
			for ( const [ type, listener ] of Object.entries( windowListeners ) ) {
				window.removeEventListener( type, listener as EventListener );
			}
		};
	}, [ target, onFiles, canDrop, onBrowserImage ] );

	return isDragging;
}
