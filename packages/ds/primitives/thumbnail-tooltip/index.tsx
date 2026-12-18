import { PreviewCard } from '@base-ui/react/preview-card';
import { clsx } from 'clsx';
import { useRef, useState, type ReactElement, type ReactNode } from 'react';
import { PreviewFrame, PreviewImage } from '../preview-frame';
import { FloatingSurface } from '../surface';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../tooltip';
import styles from './style.module.css';

const THUMBNAIL_OFFSET = 6;

export function ThumbnailTooltipImage( {
	thumbnail,
	label,
}: {
	thumbnail?: string | null;
	label: string;
} ) {
	const [ failedImage, setFailedImage ] = useState< string >();
	if ( ! thumbnail || thumbnail === failedImage ) return null;
	return (
		<PreviewFrame className={ styles.thumbnailFrame }>
			<PreviewImage src={ thumbnail } alt={ label } onError={ () => setFailedImage( thumbnail ) } />
		</PreviewFrame>
	);
}

export function ThumbnailTooltip( {
	trigger,
	thumbnail,
	label,
	children,
	side,
	className,
	independentHoverDelay,
	disabled,
	onOpenChange,
}: {
	trigger: ReactElement;
	side: 'bottom' | 'inline-end';
	className?: string;
	independentHoverDelay?: number;
	disabled?: boolean;
	onOpenChange?: ( open: boolean ) => void;
} & (
	| { thumbnail?: string | null; label: string; children?: never }
	| { children: ReactNode; thumbnail?: never; label?: never }
) ) {
	const tooltip = (
		<Tooltip disabled={ disabled } onOpenChange={ onOpenChange }>
			<TooltipTrigger delay={ independentHoverDelay ?? 150 } render={ trigger } />
			{ /* Mount the popup while loading so a closed tooltip can unmount. */ }
			<TooltipContent
				motion="popover"
				side={ side }
				align="start"
				sideOffset={ THUMBNAIL_OFFSET }
				className={ clsx( styles.siteThumbnail, className ) }
			>
				{ children ??
					( label !== undefined && (
						<ThumbnailTooltipImage thumbnail={ thumbnail } label={ label } />
					) ) }
			</TooltipContent>
		</Tooltip>
	);
	if ( independentHoverDelay === undefined ) return tooltip;
	return <TooltipProvider timeout={ 0 }>{ tooltip }</TooltipProvider>;
}

export const createThumbnailPreviewHandle = PreviewCard.createHandle;

/** A shared thumbnail that can stay open alongside tooltips on row controls. */
export function ThumbnailPreviewCard< Payload >( {
	handle,
	renderThumbnail,
	className,
}: {
	handle: PreviewCard.Handle< Payload >;
	renderThumbnail: ( payload: Payload ) => ReactNode;
	className?: string;
} ) {
	const activeTrigger = useRef< Element >( null );
	return (
		<PreviewCard.Root
			handle={ handle }
			onOpenChange={ ( open, details ) => {
				if ( open && details.trigger?.hasAttribute( 'data-thumbnail-preview-disabled' ) ) {
					details.cancel();
					return;
				}
				// A delayed blur from an earlier trigger can arrive after a hover handoff.
				if (
					! open &&
					details.reason === 'trigger-focus' &&
					activeTrigger.current &&
					details.event.target instanceof Node &&
					! activeTrigger.current.contains( details.event.target )
				) {
					details.cancel();
					return;
				}
				activeTrigger.current = open ? details.trigger ?? null : null;
			} }
		>
			{ ( { payload } ) => (
				<PreviewCard.Portal>
					<PreviewCard.Positioner
						side="inline-end"
						align="start"
						sideOffset={ THUMBNAIL_OFFSET }
						className={ styles.positioner }
					>
						<PreviewCard.Popup
							render={ <FloatingSurface /> }
							className={ clsx( styles.siteThumbnail, className ) }
						>
							{ payload !== undefined && renderThumbnail( payload ) }
						</PreviewCard.Popup>
					</PreviewCard.Positioner>
				</PreviewCard.Portal>
			) }
		</PreviewCard.Root>
	);
}

export function ThumbnailPreviewTrigger< Payload >( {
	handle,
	payload,
	render,
	disabled,
}: {
	handle: PreviewCard.Handle< Payload >;
	payload: Payload;
	render: ReactElement;
	disabled?: boolean;
} ) {
	return (
		<PreviewCard.Trigger
			handle={ handle }
			payload={ payload }
			delay={ 150 }
			closeDelay={ 100 }
			data-thumbnail-preview-disabled={ disabled || undefined }
			onClickCapture={ () => handle.close() }
			render={ render }
		/>
	);
}
