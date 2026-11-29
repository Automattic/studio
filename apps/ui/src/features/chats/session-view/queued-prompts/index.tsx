import { getMessagePreview } from '@studio/agent/protocol/reply-reference';
import {
	AttachmentChip,
	Button,
	IconButton,
	Popover,
	VisuallyHidden,
	ReorderableList,
	Spinner,
} from '@studio/ds';
import {
	AttachmentIcon,
	DragHandleIcon,
	PauseIcon,
	PlayIcon,
	PencilIcon,
	TrashIcon,
	ReplyIcon,
	TriangleAlertIcon,
} from '@studio/ds/icons';
import { __, _n, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';
import styles from './style.module.css';
import type { QueuedPrompt, QueuePauseReason } from '@/data/agent-runs/use-agent-run';

interface QueuedPromptsProps {
	prompts: QueuedPrompt[];
	onRemove: ( id: string ) => void;
	pauseReason: QueuePauseReason | null;
	busy: boolean;
	steeringAvailable: boolean;
	onResume: () => void;
	onPause: () => void;
	editingId?: string;
	onEdit: ( prompt: QueuedPrompt ) => void;
	onReorder: ( ids: string[] ) => void;
	onSend: ( prompt: QueuedPrompt ) => void;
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
	busy,
	steeringAvailable,
	onResume,
	onPause,
	editingId,
	onEdit,
	onReorder,
	onSend,
}: QueuedPromptsProps ) {
	const reorderable = prompts.length > 1 && prompts.every( ( item ) => ! item.pendingDelivery );
	if ( ! prompts.length ) return null;
	return (
		<section className={ styles.root } aria-label={ __( 'Queued messages' ) }>
			<VisuallyHidden role="status">
				{ sprintf(
					_n( '%d queued message', '%d queued messages', prompts.length ),
					prompts.length
				) }
			</VisuallyHidden>
			<div className={ styles.header }>
				<span>
					{ pauseReason === 'user'
						? __( 'Queue paused' )
						: pauseReason === 'stopped'
						? __( 'Queue paused' )
						: pauseReason === 'error'
						? __( 'Waiting after an error' )
						: __( 'Queued' ) }
				</span>
				<Button
					variant="muted-ghost"
					size="2xs"
					className={ styles.action }
					onClick={ pauseReason ? onResume : onPause }
					aria-label={
						pauseReason === 'error'
							? __( 'Retry queue' )
							: pauseReason
							? __( 'Resume queue' )
							: __( 'Pause queue' )
					}
				>
					{ pauseReason ? <PlayIcon filled /> : <PauseIcon /> }
					{ pauseReason === 'error' ? __( 'Retry' ) : pauseReason ? __( 'Resume' ) : __( 'Pause' ) }
				</Button>
			</div>
			<div className={ styles.scroll }>
				<ReorderableList
					items={ prompts }
					getItemId={ ( item ) => item.id }
					getItemLabel={ getQueuedPromptLabel }
					onReorder={ onReorder }
					className={ styles.list }
					handleSelector="[data-queue-reorder-handle]"
					disabled={ ! reorderable }
					portalPreview
					renderItem={ ( item, itemProps ) => {
						const index = prompts.findIndex( ( prompt ) => prompt.id === item.id );
						const label = getQueuedPromptLabel( item );
						return (
							<li
								key={ item.id }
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
											size="icon-2xs"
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
										{ item.images?.length ? (
											<div className={ styles.images }>
												{ item.images.map( ( image ) => (
													<Popover.Root key={ image.id }>
														<Popover.Trigger
															openOnHover
															render={
																<Button
																	variant="muted-ghost"
																	size="icon-2xs"
																	className={ styles.imageThumbnail }
																	aria-label={ sprintf( __( 'Preview %s' ), image.name ) }
																/>
															}
														>
															<img
																className={ styles.imageThumbnailContent }
																src={ `data:${ image.mimeType };base64,${ image.dataBase64 }` }
																alt=""
															/>
														</Popover.Trigger>
														<Popover.Popup>
															<img
																className={ styles.preview }
																src={ `data:${ image.mimeType };base64,${ image.dataBase64 }` }
																alt={ image.name }
															/>
														</Popover.Popup>
													</Popover.Root>
												) ) }
											</div>
										) : null }
										<span className={ styles.text } title={ label }>
											{ label }
										</span>
									</div>
									<div className={ styles.actions }>
										{ ! item.pendingDelivery &&
										editingId !== item.id &&
										( ! busy || steeringAvailable ) ? (
											<Button
												variant="muted-ghost"
												size="2xs"
												className={ styles.action }
												onClick={ () => onSend( item ) }
											>
												<ReplyIcon className={ styles.steerIcon } />
												{ __( 'Steer' ) }
											</Button>
										) : null }
										<IconButton
											variant="muted-ghost"
											size="icon-2xs"
											label={ __( 'Edit queued message' ) }
											icon={ <PencilIcon /> }
											disabled={ item.pendingDelivery || editingId === item.id }
											onClick={ () => onEdit( item ) }
										/>

										<IconButton
											variant="muted-ghost"
											size="icon-2xs"
											label={ __( 'Delete queued message' ) }
											icon={ <TrashIcon /> }
											disabled={ item.pendingDelivery || editingId === item.id }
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
		</section>
	);
}
