import { PreviewCard } from '@base-ui/react/preview-card';
import { clsx } from 'clsx';
import { useRef, useState, type ReactElement, type ReactNode } from 'react';
import { PreviewFrame, PreviewImage } from '../preview-frame';
import { FloatingSurface } from '../surface';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../tooltip';
import styles from './style.module.css';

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
				sideOffset={ side === 'bottom' ? 6 : 12 }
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

/** A thumbnail that can stay open alongside tooltips on controls inside its trigger. */
export function ThumbnailPreviewCard( {
	trigger,
	children,
	className,
	open,
	onOpenChange,
}: {
	trigger: ReactElement;
	children: ReactNode;
	className?: string;
	open: boolean;
	onOpenChange: ( open: boolean ) => void;
} ) {
	const actions = useRef< PreviewCard.Root.Actions >( null );
	return (
		<PreviewCard.Root open={ open } onOpenChange={ onOpenChange } actionsRef={ actions }>
			<PreviewCard.Trigger
				delay={ 150 }
				closeDelay={ 0 }
				onClickCapture={ () => actions.current?.close() }
				render={ trigger }
			/>
			<PreviewCard.Portal>
				<PreviewCard.Positioner
					side="inline-end"
					align="start"
					sideOffset={ 12 }
					className={ styles.positioner }
				>
					<PreviewCard.Popup
						render={ <FloatingSurface /> }
						className={ clsx( styles.siteThumbnail, className ) }
					>
						{ children }
					</PreviewCard.Popup>
				</PreviewCard.Positioner>
			</PreviewCard.Portal>
		</PreviewCard.Root>
	);
}
