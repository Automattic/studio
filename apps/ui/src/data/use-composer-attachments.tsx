import { STUDIO_CHAT_MAX_FILES } from '@studio/agent/protocol/chat-files';
import {
	STUDIO_CHAT_MAX_IMAGES,
	isStudioChatImageMimeType,
} from '@studio/agent/protocol/chat-images';
import {
	getComposerClipboardFiles,
	getLargePastedTextFile,
	mergeComposerAttachments,
	prepareComposerAttachments,
	prepareSiteComposerAttachment,
	toComposerSendAttachments,
	type ComposerAttachment,
	type ComposerSendAttachments,
} from '@studio/agent/protocol/composer-attachments';
import { SITE_CHAT_MAX_FILES, SITE_CHAT_MAX_FILE_BYTES } from '@studio/providers';
import { __, sprintf } from '@wordpress/i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import {
	getDroppedImageName,
	getDroppedImageSource,
	readDroppedDataImage,
} from './browser-image-drop';

export { toComposerSendAttachments };
export type { ComposerAttachment, ComposerSendAttachments };

export type PendingAttachment = {
	source: File | string;
	id: number;
	kind: 'file' | 'image';
	label?: string;
	cancel: () => void;
};

function getAttachmentMessages() {
	return {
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
}

export function useComposerAttachments(
	initialAttachments: ComposerAttachment[] = [],
	{
		onError,
		retainFailures = false,
		siteFiles = false,
	}: { onError?: () => void; retainFailures?: boolean; siteFiles?: boolean } = {}
) {
	const connector = useConnector();
	const [ pendingAttachments, setPendingAttachments ] = useState< PendingAttachment[] >( [] );
	const [ completion, setCompletion ] = useState< 'ready' | 'cancelled' | null >( null );
	const nextAttachmentId = useRef( 0 );
	const [ failures, setFailures ] = useState<
		{ id: number; reason: string; kind: PendingAttachment[ 'kind' ] }[]
	>( [] );
	const order = useRef( new Map< string, number >() );

	const [ error, setErrorMessage ] = useState< {
		message: string;
		kind?: PendingAttachment[ 'kind' ];
	} | null >( null );
	const setError = useCallback(
		( message: string | null, kind?: PendingAttachment[ 'kind' ] ) => {
			setErrorMessage( message ? { message, kind } : null );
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

	const restore = useCallback(
		(
			items: ComposerAttachment[] | ( ( current: ComposerAttachment[] ) => ComposerAttachment[] )
		) => {
			if ( typeof items !== 'function' ) {
				setFailures( [] );
				order.current.clear();
			}
			setError( null );
			setCompletion( null );
			setTrackedAttachments(
				typeof items === 'function' ? items( attachmentsRef.current ) : items
			);
		},
		[ setError, setTrackedAttachments ]
	);

	const removeAttachment = useCallback(
		( id: string ) => restore( ( current ) => current.filter( ( item ) => item.id !== id ) ),
		[ restore ]
	);

	// `reserved` attachments travel in the same message from elsewhere, so they
	// count against the limits without joining this list.
	const attachFile = useCallback(
		async (
			source: File | string,
			signal: AbortSignal,
			reserved: ComposerAttachment[],
			id: number,
			messages: ReturnType< typeof getAttachmentMessages >
		) => {
			let file: File;
			if ( typeof source === 'string' ) {
				try {
					const image = /^data:/i.test( source )
						? readDroppedDataImage( source )
						: /^https?:\/\//i.test( source )
						? await connector.downloadChatImage?.( source, signal )
						: null;
					if ( signal.aborted ) return null;
					if ( image === 'too-large' ) return messages.imageTooLarge;
					if ( ! image?.size || ! isStudioChatImageMimeType( image.type ) )
						return messages.imageReadFailed;
					file = new File( [ image ], getDroppedImageName( source, image.type ), {
						type: image.type,
					} );
				} catch {
					return messages.imageReadFailed;
				}
			} else {
				file = source;
			}

			if ( siteFiles ) {
				if ( file.size > SITE_CHAT_MAX_FILE_BYTES ) return __( 'Files must be 8 MB or smaller.' );
				const full = () => attachmentsRef.current.length >= SITE_CHAT_MAX_FILES;
				if ( full() ) return __( 'You can attach up to 8 files per message.' );
				const item = await prepareSiteComposerAttachment( file, signal );
				if ( signal.aborted ) return null;
				if ( full() ) return __( 'You can attach up to 8 files per message.' );
				setTrackedAttachments( [ ...attachmentsRef.current, item ] );
				return null;
			}
			const prepared = await prepareComposerAttachments( [ file ], {
				resolveFilePath: ( item ) => connector.getFilePath( item, signal ),
				signal,
				messages,
				existingAttachments: [ ...reserved, ...attachmentsRef.current ],
			} );
			if ( signal.aborted || ! prepared.attachments.length ) return prepared.error;

			const existing = [ ...reserved, ...attachmentsRef.current ];
			const merged = mergeComposerAttachments( existing, prepared.attachments, messages );
			for ( const entry of prepared.attachments ) order.current.set( entry.id, id );
			setTrackedAttachments(
				merged.attachments
					.slice( reserved.length )
					.sort(
						( a, b ) => ( order.current.get( a.id ) ?? -1 ) - ( order.current.get( b.id ) ?? -1 )
					)
			);
			return merged.error;
		},
		[ connector, setTrackedAttachments, siteFiles ]
	);

	const attach = useCallback(
		async ( sources: ( File | string )[], reserved: ComposerAttachment[] = [] ) => {
			if ( ! sources.length ) return;
			const queue = sources.map( ( source ) => {
				const id = nextAttachmentId.current++;
				const controller = new AbortController();
				const finish = () =>
					setPendingAttachments( ( pending ) => pending.filter( ( item ) => item.id !== id ) );
				const item: PendingAttachment = {
					source,
					id,
					kind:
						typeof source === 'string' || isStudioChatImageMimeType( source.type )
							? 'image'
							: 'file',
					label: typeof source === 'string' ? undefined : source.name,
					cancel: () => {
						controller.abort();
						finish();
						setCompletion( 'cancelled' );
					},
				};
				return { item, source, signal: controller.signal, finish };
			} );
			setError( null );
			setCompletion( null );
			setPendingAttachments( ( pending ) => [
				...pending,
				...queue.map( ( entry ) => entry.item ),
			] );

			// Show the whole selection immediately, but apply attachment limits in selection order.
			const messages = getAttachmentMessages();
			const errors = new Set< string >();
			for ( const { item, source, signal, finish } of queue ) {
				if ( signal.aborted ) continue;
				try {
					const failure = await attachFile( source, signal, reserved, item.id, messages ).catch(
						() => __( 'This file could not be attached' )
					);
					if ( signal.aborted ) continue;
					if ( failure ) {
						if (
							retainFailures &&
							( failure === messages.maxImages ||
								failure === messages.maxFiles ||
								failure === messages.totalImagesTooLarge )
						) {
							toast.error( failure, { id: 'composer-attachment-limit' } );
							continue;
						}
						if ( retainFailures && ( siteFiles || failure !== messages.imageTooLarge ) ) {
							setFailures( ( current ) => [
								...current,
								{ id: item.id, reason: failure, kind: item.kind },
							] );
							continue;
						}
						errors.add( failure );
						setError( [ ...errors ].join( ' ' ), item.kind );
					} else {
						setCompletion( 'ready' );
					}
				} finally {
					if ( ! signal.aborted ) finish();
				}
			}
		},
		[ attachFile, retainFailures, setError, siteFiles ]
	);

	const addFiles = useCallback(
		( incoming: FileList | ( File | string )[], reserved?: ComposerAttachment[] ) =>
			attach( Array.from( incoming ), reserved ),
		[ attach ]
	);
	const addDroppedImage = useCallback( ( source: string ) => attach( [ source ] ), [ attach ] );

	const onPaste = useCallback(
		( event: React.ClipboardEvent ) => {
			const files = getComposerClipboardFiles( event.clipboardData );
			const textFile = files.length ? null : getLargePastedTextFile( event.clipboardData );
			if ( textFile ) files.push( textFile );
			if ( files.length === 0 ) {
				return;
			}
			event.preventDefault();
			void addFiles( files );
		},
		[ addFiles ]
	);

	const getAttachmentStatus = () => {
		if ( pendingAttachments.length > 1 ) return __( 'Attaching files…' );
		if ( pendingAttachments.length ) return __( 'Attaching file…' );
		if ( failures.length || error ) return '';
		if ( completion === 'ready' ) return __( 'Attachments ready' );
		if ( completion === 'cancelled' ) return __( 'Attachment canceled' );
		return '';
	};

	const failure = failures[ 0 ];
	const dismissError = () => {
		if ( failure ) {
			setFailures( ( current ) => current.filter( ( f ) => f.id !== failure.id ) );
		} else {
			setError( null );
		}
	};

	return {
		error: failure?.reason ?? error?.message ?? null,
		errorKind: failure?.kind ?? error?.kind,
		dismissError,
		hasFailedAttachment: !! failure,
		setError,
		attachments,
		addFiles,
		pendingAttachments,
		attachmentStatus: getAttachmentStatus(),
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
