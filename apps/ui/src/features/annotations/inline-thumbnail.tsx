import { toImageDataUrl, type StudioChatImage } from '@studio/agent/protocol/chat-images';
import { Button, Popover, Tooltip, TooltipContent, TooltipTrigger } from '@studio/ds';
import { __, sprintf } from '@wordpress/i18n';
import styles from './inline-thumbnail.module.css';

export function AnnotationInlineThumbnails( {
	images,
	interactive = false,
}: {
	images?: StudioChatImage[];
	interactive?: boolean;
} ) {
	if ( ! images?.length ) return null;

	return (
		<span className={ styles.thumbnails }>
			{ images.map( ( image ) => (
				<AnnotationInlineThumbnail
					key={ image.id }
					name={ image.name }
					src={ toImageDataUrl( image.mimeType, image.dataBase64 ) }
					interactive={ interactive }
				/>
			) ) }
		</span>
	);
}

function AnnotationInlineThumbnail( {
	name,
	src,
	interactive,
}: {
	name: string;
	src: string;
	interactive: boolean;
} ) {
	if ( interactive ) {
		return (
			<Popover.Root>
				<Popover.Trigger
					openOnHover
					render={
						<Button
							variant="ghost"
							className={ styles.thumbnail }
							aria-label={ sprintf( __( 'Preview %s' ), name ) }
						/>
					}
				>
					<img src={ src } alt="" />
				</Popover.Trigger>
				<Popover.Popup side="top" sideOffset={ 8 } className={ styles.preview }>
					<img src={ src } alt={ name } />
				</Popover.Popup>
			</Popover.Root>
		);
	}

	return (
		<Tooltip>
			<TooltipTrigger render={ <span className={ styles.thumbnail } /> }>
				<img src={ src } alt={ name } />
			</TooltipTrigger>
			<TooltipContent
				side="right"
				align="start"
				className={ styles.preview }
				role="tooltip"
				aria-label={ name }
			>
				<img src={ src } alt="" />
			</TooltipContent>
		</Tooltip>
	);
}
