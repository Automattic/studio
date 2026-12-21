import { IconButton, ToolbarButton, Tooltip, TooltipContent, TooltipTrigger } from '@studio/ds';
import { ChatIcon, FullscreenIcon, PanelRightIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import styles from './style.module.css';

export function PanelLayoutControls( {
	open,
	showFullView,
	onOpenChange,
	fullscreen,
	onFullscreenChange,
}: {
	open: boolean;
	showFullView: boolean;
	onOpenChange: ( open: boolean ) => void;
	fullscreen: boolean;
	onFullscreenChange: ( fullscreen: boolean ) => void;
} ) {
	const label = fullscreen ? __( 'Show chat' ) : __( 'Expand panel' );
	const Icon = fullscreen ? ChatIcon : FullscreenIcon;
	return (
		<div className={ styles.controls }>
			<div
				className={ styles.fullView }
				data-visible={ showFullView || undefined }
				aria-hidden={ ! showFullView || undefined }
				inert={ ! showFullView }
			>
				<Tooltip disabled={ fullscreen }>
					<TooltipTrigger
						render={
							<ToolbarButton
								data-icon-button={ fullscreen ? undefined : '' }
								aria-label={ label }
								onClick={ () => onFullscreenChange( ! fullscreen ) }
							/>
						}
					>
						<Icon data-icon="inline-start" />
						{ fullscreen && label }
					</TooltipTrigger>
					<TooltipContent side="bottom">{ label }</TooltipContent>
				</Tooltip>
			</div>
			<IconButton
				highlightOnToggle={ false }
				icon={ <PanelRightIcon /> }
				label={ open ? __( 'Hide panel' ) : __( 'Show panel' ) }
				aria-pressed={ open }
				data-workspace-layout={ ! open ? 'chat' : fullscreen ? 'panel' : 'split' }
				onClick={ () => onOpenChange( ! open ) }
				tooltipSide="bottom"
			/>
		</div>
	);
}
