import { IconButton, Tooltip, TooltipShortcutContent, TooltipTrigger } from '@studio/ds';
import { ArrowUpIcon, PlayIcon, SquareIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { displayShortcut } from '@wordpress/keycodes';
import styles from './style.module.css';
import type { SubmitFeedback } from '@studio/ds/hooks';

export function SendButton( {
	label,
	tooltipLabel = label,
	canSend,
	steeringAvailable = false,
	steerFirst,
	feedback,
	onSend,
}: {
	label: string;
	tooltipLabel?: string;
	canSend: boolean;
	steeringAvailable?: boolean;
	steerFirst?: boolean;
	feedback: SubmitFeedback;
	onSend: () => void;
} ) {
	return (
		<Tooltip>
			<TooltipTrigger
				render={
					<IconButton
						data-composer-send
						variant={ feedback ? 'destructive' : 'accent' }
						onClick={ onSend }
						disabled={ ! canSend }
						label={ label }
						shortcut={ { ariaKeyShortcut: 'Enter', displayShortcut: '↵' } }
						icon={ <ArrowUpIcon /> }
						tooltip={ false }
					/>
				}
			/>
			<TooltipShortcutContent
				shortcuts={ [
					{ label: tooltipLabel, shortcut: '↵' },
					...( steeringAvailable
						? [
								{
									label: steerFirst ? __( 'Queue' ) : __( 'Steer' ),
									shortcut: displayShortcut.primary( '↵' ),
								},
						  ]
						: [] ),
				] }
			/>
		</Tooltip>
	);
}

export function StartButton( {
	disabled,
	isStarting,
	onStart,
}: {
	disabled: boolean;
	isStarting: boolean;
	onStart: () => void;
} ) {
	return (
		<IconButton
			variant="accent"
			label={ isStarting ? __( 'Starting site' ) : __( 'Start site' ) }
			icon={ <PlayIcon filled /> }
			loading={ isStarting }
			loadingMode="replace"
			disabled={ disabled }
			onClick={ onStart }
		/>
	);
}

export interface ResumeQueueAction {
	label: string;
	onClick: () => void;
}

export function RunButton( {
	isInterrupting,
	onStop,
	resumeQueueAction,
}: {
	isInterrupting: boolean;
	onStop: () => void;
	resumeQueueAction?: ResumeQueueAction;
} ) {
	const stopLabel = isInterrupting ? __( 'Force stop' ) : __( 'Stop response' );
	return (
		<IconButton
			variant="accent"
			className={ styles.stopButton }
			onClick={ resumeQueueAction?.onClick ?? onStop }
			label={ resumeQueueAction?.label ?? stopLabel }
			icon={ resumeQueueAction ? <PlayIcon filled /> : <SquareIcon fill="currentColor" /> }
			aria-busy={ isInterrupting }
		/>
	);
}
