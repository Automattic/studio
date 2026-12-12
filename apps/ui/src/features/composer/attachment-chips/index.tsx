import {
	formatComposerAttachmentSize,
	getComposerAttachmentImageSrc,
	getComposerAttachmentTextPreview,
	getComposerAttachmentTypeDescription,
	hasComposerAttachmentVisualPreview,
	watchComposerAttachmentTextScroll,
} from '@studio/agent/protocol/composer-attachment-preview';
import {
	AttachmentChip as AttachmentChipSurface,
	AttachmentChipTrigger,
	AttachmentRemoveButton,
	Popover,
	Spinner,
} from '@studio/ds';
import { AttachmentIcon, StickerIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { useLayoutEffect, useRef } from 'react';
import { AnnotationReviewChip } from '@/features/annotations';
import styles from './style.module.css';
import type { ComposerAttachment, PendingAttachment } from '@/data/use-composer-attachments';

function AttachmentTextPreview( { text }: { text: string } ) {
	const viewportRef = useRef< HTMLDivElement | null >( null );
	const textRef = useRef< HTMLPreElement | null >( null );

	useLayoutEffect( () => {
		return watchComposerAttachmentTextScroll( viewportRef.current, textRef.current );
	}, [ text ] );

	return (
		<div className={ styles.attachmentPreviewTextViewport } ref={ viewportRef }>
			<pre className={ styles.attachmentPreviewText } ref={ textRef }>
				{ text }
			</pre>
		</div>
	);
}

function renderAttachmentVisual( attachment: ComposerAttachment ) {
	const imageSrc = getComposerAttachmentImageSrc( attachment );
	if ( imageSrc ) {
		return <img className={ styles.attachmentPreviewImage } src={ imageSrc } alt="" />;
	}
	const textPreview = getComposerAttachmentTextPreview( attachment );
	return textPreview ? <AttachmentTextPreview text={ textPreview } /> : null;
}

export function ComposerAttachmentChip( {
	attachment,
	isAnnotations = false,
	disabled,
	onRemove,
}: {
	attachment: ComposerAttachment;
	isAnnotations?: boolean;
	disabled?: boolean;
	onRemove: () => void;
} ) {
	const imageSrc = attachment.kind === 'image' ? getComposerAttachmentImageSrc( attachment ) : null;
	const sizeLabel = formatComposerAttachmentSize( attachment.size );
	const label = sizeLabel
		? sprintf(
				/* translators: 1: attachment file name, 2: attachment size. */
				__( '%1$s, %2$s' ),
				attachment.name,
				sizeLabel
		  )
		: attachment.name;
	const content = (
		<>
			<Popover.Root>
				<Popover.Trigger
					openOnHover
					render={
						<AttachmentChipTrigger
							className={ imageSrc ? styles.imageTrigger : undefined }
							aria-label={ sprintf( __( 'Preview %s' ), attachment.name ) }
						/>
					}
				>
					{ imageSrc ? (
						<img className={ styles.attachmentThumb } src={ imageSrc } alt="" />
					) : (
						<>
							{ isAnnotations ? (
								<StickerIcon />
							) : (
								<AttachmentIcon kind={ attachment.kind } mimeType={ attachment.mimeType } />
							) }
							<span className={ styles.attachmentName }>{ attachment.name }</span>
						</>
					) }
				</Popover.Trigger>
				<Popover.Popup
					side="top"
					align="start"
					sideOffset={ 8 }
					className={ styles.attachmentPreview }
					aria-label={ attachment.name }
					initialFocus={ ( interactionType ) => interactionType === 'keyboard' }
				>
					{ hasComposerAttachmentVisualPreview( attachment ) && (
						<div className={ styles.attachmentPreviewArtwork }>
							{ renderAttachmentVisual( attachment ) }
						</div>
					) }
					<div className={ styles.attachmentPreviewDetails }>
						<Popover.Title>{ attachment.name }</Popover.Title>
						<Popover.Description>
							{ [ getComposerAttachmentTypeDescription( attachment, __( 'File' ) ), sizeLabel ]
								.filter( Boolean )
								.join( ' · ' ) }
						</Popover.Description>
					</div>
				</Popover.Popup>
			</Popover.Root>
			<AttachmentRemoveButton
				variant={ isAnnotations ? 'inset' : undefined }
				label={ __( 'Remove attachment' ) }
				disabled={ disabled }
				onClick={ onRemove }
			/>
		</>
	);
	return imageSrc ? (
		<li className={ styles.attachment } aria-label={ label }>
			{ content }
		</li>
	) : (
		<AttachmentChipSurface
			variant={ isAnnotations ? 'outline' : undefined }
			render={ <li /> }
			aria-label={ label }
		>
			{ content }
		</AttachmentChipSurface>
	);
}

function PendingAttachmentChip( {
	item,
	onReturnFocus,
}: {
	item: PendingAttachment;
	onReturnFocus: () => void;
} ) {
	const chipRef = useRef< HTMLLIElement >( null );
	useLayoutEffect( () => {
		const chip = chipRef.current;
		return () => {
			if ( chip?.contains( document.activeElement ) ) onReturnFocus();
		};
	}, [ onReturnFocus ] );

	const cancelLabel = item.label
		? sprintf(
				/* translators: %s: file name. */
				__( 'Cancel attaching %s' ),
				item.label
		  )
		: item.count > 1
		? __( 'Cancel attachments' )
		: __( 'Cancel attachment' );
	const cancel = (
		<AttachmentRemoveButton
			variant="inset"
			label={ cancelLabel }
			onClick={ () => {
				onReturnFocus();
				item.cancel();
			} }
		/>
	);
	return item.kind === 'image' ? (
		<li ref={ chipRef } className={ styles.attachment } data-pending>
			<Spinner aria-hidden="true" />
			{ cancel }
		</li>
	) : (
		<AttachmentChipSurface
			render={ <li ref={ chipRef } /> }
			className={ styles.pendingFile }
			data-pending
		>
			<Spinner aria-hidden="true" />
			<span className={ styles.attachmentName }>{ item.label ?? __( 'Attaching files…' ) }</span>
			{ cancel }
		</AttachmentChipSurface>
	);
}

export function PendingAttachments( {
	items,
	onReturnFocus,
}: {
	items: PendingAttachment[];
	onReturnFocus: () => void;
} ) {
	return items.map( ( item ) => (
		<PendingAttachmentChip key={ item.id } item={ item } onReturnFocus={ onReturnFocus } />
	) );
}

export function AttachmentChips( {
	attachments,
	pendingAttachments,
	onReturnFocus,
	annotationsAttachment,
	annotationSiteId,
	onRemove,
}: {
	annotationSiteId?: string;
	attachments: ComposerAttachment[];
	pendingAttachments: PendingAttachment[];
	onReturnFocus: () => void;
	annotationsAttachment: ComposerAttachment | null;
	onRemove: ( attachment: ComposerAttachment ) => void;
} ) {
	return (
		<ul className={ styles.attachments } aria-label={ __( 'Attachments' ) }>
			{ attachments.map( ( attachment ) =>
				attachment === annotationsAttachment && annotationSiteId ? (
					<AnnotationReviewChip
						key={ attachment.id }
						siteId={ annotationSiteId }
						label={ attachment.name }
						description={ sprintf(
							__( '%1$s, %2$s' ),
							attachment.name,
							formatComposerAttachmentSize( attachment.size )
						) }
						onRemove={ () => onRemove( attachment ) }
					/>
				) : (
					<ComposerAttachmentChip
						key={ attachment.id }
						attachment={ attachment }
						isAnnotations={ attachment === annotationsAttachment }
						onRemove={ () => onRemove( attachment ) }
					/>
				)
			) }
			<PendingAttachments items={ pendingAttachments } onReturnFocus={ onReturnFocus } />
		</ul>
	);
}
