import { toImageDataUrl } from '@studio/agent/protocol/chat-images';
import { ImageGallery } from '../conversation/image-gallery';
import { getMessagePreview } from '@studio/agent/protocol/reply-reference';
import {
	AttachmentChip,
	Button,
	IconButton,
	VisuallyHidden,
	ReorderableList,
	Spinner,
} from '@studio/ds';
import {
	AttachmentIcon,
	DragHandleIcon,
	PencilIcon,
	TrashIcon,
	ReplyIcon,
	TriangleAlertIcon,
} from '@studio/ds/icons';
import { __, _n, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { AnnotationInlineThumbnails } from '@/features/annotations';

import styles from './style.module.css';
import type { QueuedPrompt, QueuePauseReason } from '@/data/agent-runs/use-agent-run';

interface QueuedPromptsProps {
	prompts: QueuedPrompt[];
	onRemove: ( id: string ) => void;
	pauseReason: QueuePauseReason | null;
	waitingForAnswer: boolean;
	busy: boolean;
	steeringAvailable: boolean;
	editingId?: string;
	locked?: boolean;
	onEdit: ( prompt: QueuedPrompt ) => void;
	onReorder: ( ids: string[] ) => void;
	onSend: ( prompt: QueuedPrompt ) => void;
	// Present while the queue is paused and the agent is free to take it.
	onResume?: () => void;
}

function getQueuedPromptLabel( item: QueuedPrompt ) {
	if ( item.visualAnnotations?.length ) {
		const comments = new Map< string, string >();
		for ( const note of item.visualAnnotations ) {
			const text = note.comment.trim();
			const key = text.replace( /\s+/g, ' ' ).replace( /\.$/, '' );
			if ( key && ! comments.has( key ) ) comments.set( key, text );
		}
		if ( comments.size ) return Array.from( comments.values() ).join( ' · ' );
	}
	return (
		( item.displayMessage ?? item.prompt ) ||
		[ ...( item.images ?? [] ), ...( item.files ?? [] ) ]
			.map( ( file ) => file.name )
			.join( ', ' ) ||
		__( 'Attachment' )
	);
}

export function QueuedPrompts( {
	prompts,
	onRemove,
	pauseReason,
	waitingForAnswer,
	busy,
	steeringAvailable,
	editingId,
	locked = false,
	onEdit,
	onReorder,
	onSend,
	onResume,
}: QueuedPromptsProps ) {
	if ( ! prompts.length ) return null;
	const hasPendingDelivery = prompts.some( ( item ) => item.pendingDelivery );
	const reorderable = ! locked && prompts.length > 1 && ! hasPendingDelivery;
	const error = ! waitingForAnswer && pauseReason === 'error';
	return (
		<section className={ styles.root } aria-label={ __( 'Queued messages' ) }>
			<VisuallyHidden role="status">
				{ sprintf(
					_n( '%d queued message', '%d queued messages', prompts.length ),
					prompts.length
				) }
			</VisuallyHidden>
			<div className={ styles.scroll }>
				<ReorderableList
					items={ prompts }
					getItemId={ ( item ) => item.id }
					getItemLabel={ getQueuedPromptLabel }
					onReorder={ ( ids ) => onReorder( ids ) }
					className={ styles.list }
					previewClassName={ styles.dragPreview }
					handleSelector="[data-queue-reorder-handle]"
					disabled={ ! reorderable }
					reorderOnDrag
					portalPreview
					renderItem={ ( item, itemProps ) => {
						const index = prompts.findIndex( ( prompt ) => prompt.id === item.id );
						const label = getQueuedPromptLabel( item );
						return (
							<li
								key={ item.id }
								data-queue-id={ item.id }
								{ ...itemProps }
								className={ clsx( styles.item, itemProps.className ) }
							>
								<div className={ styles.row }>
									{ item.pendingDelivery ? (
										<span className={ styles.queueIcon }>
											{ pauseReason === 'error' ? (
												<TriangleAlertIcon
													role="status"
													aria-label={ __( 'Delivery not confirmed' ) }
												/>
											) : (
												<Spinner aria-label={ __( 'Sending message' ) } />
											) }
										</span>
									) : (
										<IconButton
											variant="muted-ghost"
											className={ styles.grip }
											icon={ <DragHandleIcon /> }
											tooltip={ false }
											disabled={ ! reorderable }
											data-queue-reorder-handle={ reorderable || undefined }
											label={ sprintf( __( 'Reorder queued message %d' ), index + 1 ) }
											aria-description={ __(
												'Drag to reorder, or use the Up and Down arrow keys.'
											) }
										/>
									) }

									<div className={ styles.message }>
										{ item.images && item.images.length > 1 ? (
											<ImageGallery
												inline
												images={ item.images.map( ( image ) => ( {
													name: image.name,
													label: image.name,
													src: toImageDataUrl( image.mimeType, image.dataBase64 ),
												} ) ) }
											/>
										) : (
											<AnnotationInlineThumbnails images={ item.images } interactive />
										) }
										<span
											className={ styles.text }
											title={ label }
											data-queue-reorder-handle={ reorderable || undefined }
										>
											{ label }
										</span>
									</div>
									<div className={ styles.actions }>
										{ item.pendingDelivery && (
											<span className={ styles.delivery }>
												{ pauseReason === 'error' ? __( 'Unconfirmed' ) : __( 'Steering…' ) }
											</span>
										) }
										{ ! locked &&
										! item.pendingDelivery &&
										editingId !== item.id &&
										( ! busy || steeringAvailable ) ? (
											<Button variant="muted-ghost" onClick={ () => onSend( item ) }>
												<ReplyIcon data-icon="inline-start" className={ styles.steerIcon } />
												{ busy ? __( 'Steer' ) : __( 'Send now' ) }
											</Button>
										) : null }
										<IconButton
											variant="muted-ghost"
											label={ __( 'Edit queued message' ) }
											tooltipLabel={ __( 'Edit' ) }
											icon={ <PencilIcon /> }
											disabled={ locked || item.pendingDelivery || editingId === item.id }
											onClick={ () => onEdit( item ) }
										/>

										<IconButton
											variant="muted-ghost"
											label={ __( 'Delete queued message' ) }
											tooltipLabel={ __( 'Delete' ) }
											icon={ <TrashIcon /> }
											disabled={ locked || item.pendingDelivery || editingId === item.id }
											onClick={ () => onRemove( item.id ) }
										/>
									</div>
								</div>
								<div className={ styles.details }>
									{ item.reply ? (
										<div className={ styles.reference }>
											<ReplyIcon />
											{ getMessagePreview( item.reply.excerpt ) }
										</div>
									) : null }
									{ item.files?.length ? (
										<div className={ styles.attachments }>
											{ item.files?.map( ( file ) => (
												<AttachmentChip key={ file.id }>
													<AttachmentIcon kind="file" mimeType={ file.mimeType } />
													{ file.name }
												</AttachmentChip>
											) ) }
										</div>
									) : null }
								</div>
								<VisuallyHidden>{ sprintf( __( 'Queued message %d' ), index + 1 ) }</VisuallyHidden>
							</li>
						);
					} }
				/>
			</div>
			{ onResume && (
				<div className={ styles.recovery }>
					<span role="status">
						{ error
							? hasPendingDelivery
								? __( 'Delivery not confirmed' )
								: __( 'Couldn’t send' )
							: __( 'Paused' ) }
					</span>
					<Button variant="ghost" onClick={ onResume }>
						{ error ? __( 'Retry' ) : __( 'Resume' ) }
					</Button>
				</div>
			) }
		</section>
	);
}
