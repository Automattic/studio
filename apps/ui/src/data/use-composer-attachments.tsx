import { STUDIO_CHAT_MAX_FILES } from '@studio/agent/protocol/chat-files';
import { STUDIO_CHAT_MAX_IMAGES } from '@studio/agent/protocol/chat-images';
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

export { toComposerSendAttachments };
export type { ComposerAttachment, ComposerSendAttachments };

export function useComposerAttachments(
	initialAttachments: ComposerAttachment[] = [],
	onError?: () => void
) {
	const connector = useConnector();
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

	// `reserved` attachments travel in the same message from elsewhere, so they
	// count against the limits without joining this list.
	const addFiles = useCallback(
		async ( incoming: FileList | File[], reserved: ComposerAttachment[] = [] ) => {
			const list = Array.from( incoming );
			if ( list.length === 0 ) {
				return;
			}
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

			const prepared = await prepareComposerAttachments( list, {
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

	return {
		error,
		setError,
		attachments,
		addFiles,
		removeAttachment,
		restore,
		pasteHandlers: { onPaste },
	};
}

// Files dragged anywhere over `target`. The depth count keeps the state steady
// while the pointer crosses child elements; a drop or cancel anywhere resets it.
export function useFileDrop(
	target: HTMLElement | null,
	onFiles: ( files: FileList, transfer: DataTransfer ) => void,
	canDrop?: ( transfer: DataTransfer ) => boolean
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
		const onDragEnter = ( event: DragEvent ) => {
			if ( hasFiles( event ) ) {
				event.stopPropagation();
				if ( depth === 0 && event.dataTransfer ) {
					isAllowed = canDrop?.( event.dataTransfer ) ?? true;
				}
				depth += 1;
				setIsDragging( isAllowed );
			}
		};
		const onDragOver = ( event: DragEvent ) => {
			if ( hasFiles( event ) ) {
				event.stopPropagation();
				event.preventDefault();
				if ( ! isAllowed && event.dataTransfer ) event.dataTransfer.dropEffect = 'none';
			}
		};
		const onDragLeave = ( event: DragEvent ) => {
			if ( hasFiles( event ) ) {
				event.stopPropagation();
				depth = Math.max( 0, depth - 1 );
				setIsDragging( isAllowed && depth > 0 );
			}
		};
		const onDrop = ( event: DragEvent ) => {
			if ( ! hasFiles( event ) ) {
				return;
			}
			event.preventDefault();
			event.stopPropagation();
			reset();
			const transfer = event.dataTransfer;
			if ( transfer?.files.length && ( canDrop?.( transfer ) ?? true ) ) {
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
		for ( const [ type, listener ] of Object.entries( windowListeners ) ) {
			window.addEventListener( type, listener as EventListener );
		}
		return () => {
			for ( const [ type, listener ] of Object.entries( listeners ) ) {
				target.removeEventListener( type, listener as EventListener );
			}
			for ( const [ type, listener ] of Object.entries( windowListeners ) ) {
				window.removeEventListener( type, listener as EventListener );
			}
		};
	}, [ target, onFiles, canDrop ] );

	return isDragging;
}
