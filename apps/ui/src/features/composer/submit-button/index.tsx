import { IconButton, Tooltip, TooltipShortcutContent, TooltipTrigger } from '@studio/ds';
import { ArrowUpIcon, CheckIcon, PlayIcon, SquareIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { ariaKeyShortcut, displayShortcut } from '@wordpress/keycodes';
import { usePrimaryModifier } from '@/lib/keyboard';
import styles from './style.module.css';

export function SendButton( {
	label,
	tooltipLabel = label,
	canSend,
	hasError,
	steeringAvailable,
	steerFirst,
	onSend,
}: {
	label: string;
	tooltipLabel?: string;
	canSend: boolean;
	hasError: boolean;
	steeringAvailable: boolean;
	steerFirst: boolean;
	onSend: ( event: MouseEvent ) => void;
} ) {
	const modifierHeld = usePrimaryModifier();
	const alternate = steeringAvailable && modifierHeld;
	const actionLabel = alternate
		? steerFirst
			? __( 'Queue message' )
			: __( 'Steer message' )
		: label;
	return (
		<Tooltip>
			<TooltipTrigger
				render={
					<IconButton
						data-composer-send
						variant={ hasError ? 'destructive' : 'accent' }
						onClick={ ( event ) => onSend( event.nativeEvent ) }
						disabled={ ! canSend }
						label={ actionLabel }
						aria-keyshortcuts={ alternate ? ariaKeyShortcut.primary( 'Enter' ) : 'Enter' }
						icon={ steerFirst && alternate ? <CheckIcon /> : <ArrowUpIcon /> }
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

export interface ResumeQueueAction {
	label: string;
	onClick: () => void;
}

export function RunButton( {
	isInterrupting,
	onStop,
	resumeQueueAction,
	secondary,
}: {
	isInterrupting: boolean;
	onStop: () => void;
	resumeQueueAction?: ResumeQueueAction;
	secondary: boolean;
} ) {
	const stopLabel = isInterrupting ? __( 'Force stop' ) : __( 'Stop response' );
	return (
		<IconButton
			variant={ secondary ? 'muted-ghost' : 'accent' }
			className={ styles.stopButton }
			onClick={ resumeQueueAction?.onClick ?? onStop }
			label={ resumeQueueAction?.label ?? stopLabel }
			icon={ resumeQueueAction ? <PlayIcon filled /> : <SquareIcon fill="currentColor" /> }
			aria-busy={ isInterrupting }
		/>
	);
}
