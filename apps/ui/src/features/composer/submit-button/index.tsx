import { IconButton, Tooltip, TooltipShortcutContent, TooltipTrigger } from '@studio/ds';
import { ArrowUpIcon, CheckIcon, PlayIcon, SquareIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { ariaKeyShortcut, displayShortcut } from '@wordpress/keycodes';
import { usePrimaryModifier } from '@/lib/keyboard';
import styles from './style.module.css';

export function SendButton( {
	busy,
	answering,
	addToQueue,
	canSend,
	hasError,
	steeringAvailable,
	steerFirst,
	onSend,
}: {
	busy: boolean;
	answering: boolean;
	addToQueue: boolean;
	canSend: boolean;
	hasError: boolean;
	steeringAvailable: boolean;
	steerFirst: boolean;
	onSend: ( event: MouseEvent ) => void;
} ) {
	const modifierHeld = usePrimaryModifier();
	const canQueueAnswer = answering && busy;
	const alternate = ( steeringAvailable || canQueueAnswer ) && modifierHeld;
	const label = answering
		? alternate
			? __( 'Queue message' )
			: __( 'Send answer' )
		: busy
		? steerFirst !== alternate
			? __( 'Steer message' )
			: __( 'Queue message' )
		: addToQueue
		? __( 'Add to queue' )
		: __( 'Send message' );
	const tooltipLabel = answering
		? __( 'Send answer' )
		: busy
		? steerFirst
			? __( 'Steer' )
			: __( 'Queue' )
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
						label={ label }
						aria-keyshortcuts={ alternate ? ariaKeyShortcut.primary( 'Enter' ) : 'Enter' }
						icon={ steerFirst && alternate ? <CheckIcon /> : <ArrowUpIcon /> }
						tooltip={ false }
					/>
				}
			/>
			<TooltipShortcutContent
				shortcuts={ [
					{ label: tooltipLabel, shortcut: '↵' },
					...( steeringAvailable || canQueueAnswer
						? [
								{
									label: canQueueAnswer || steerFirst ? __( 'Queue' ) : __( 'Steer' ),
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
