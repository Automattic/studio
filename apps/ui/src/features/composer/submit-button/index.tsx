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
	feedback,
	onSend,
}: {
	label: string;
	tooltipLabel?: string;
	canSend: boolean;
	steeringAvailable?: boolean;
	feedback: SubmitFeedback;
	onSend: () => void;
} ) {
	return (
		<Tooltip>
			<TooltipTrigger
				render={
					<IconButton
						variant={ feedback ? 'destructive' : 'accent' }
						size="icon"
						className={ styles.edgeAction }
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
						? [ { label: __( 'Steer' ), shortcut: displayShortcut.primary( '↵' ) } ]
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
			size="icon"
			className={ styles.edgeAction }
			label={ isStarting ? __( 'Starting site' ) : __( 'Start site' ) }
			icon={ <PlayIcon filled /> }
			loading={ isStarting }
			loadingMode="replace"
			disabled={ disabled }
			onClick={ onStart }
		/>
	);
}

export function StopButton( {
	isInterrupting,
	onStop,
	variant = 'accent',
}: {
	isInterrupting: boolean;
	onStop: () => void;
	variant?: 'accent' | 'ghost';
} ) {
	return (
		<IconButton
			variant={ variant }
			size="icon"
			className={ styles.stopButton }
			onClick={ onStop }
			label={ isInterrupting ? __( 'Force stop' ) : __( 'Stop response' ) }
			icon={ <SquareIcon fill="currentColor" /> }
			aria-busy={ isInterrupting }
		/>
	);
}
