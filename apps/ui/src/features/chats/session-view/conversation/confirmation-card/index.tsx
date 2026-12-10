import { SKIPPED_QUESTION, STOPPED_WITHOUT_ANSWER } from '@studio/agent/protocol/tools';
import { Alert, AlertActions, AlertDescription, AlertTitle, Button } from '@studio/ds';
import { CheckIcon, TriangleAlertIcon, XIcon } from '@studio/ds/icons';
import { memo } from 'react';
import { joinedAttributes, type Joined } from '@/features/chats/session-view/conversation/joined';
import styles from './style.module.css';
import type { AgentQuestionRenderItem } from '@/features/chats/session-view/conversation/transcript-items';

// Studio's confirmation card before a destructive action: its heading, what the
// action acts on and changes, and approve and decline, its two options in order.
export const ConfirmationCard = memo( function ConfirmationCard( {
	question,
	isWaiting,
	pickedLabel,
	onAnswer,
	...joined
}: {
	question: AgentQuestionRenderItem;
	// The action waits on this card's answer.
	isWaiting: boolean;
	pickedLabel: string | undefined;
	onAnswer: ( question: string, label: string ) => void;
} & Joined ) {
	const [ approve, decline ] = question.options;
	const picked = question.options.find( ( option ) => option.label === pickedLabel );
	// What the user wrote instead of choosing, which declined the action.
	const reply =
		! picked && pickedLabel !== STOPPED_WITHOUT_ANSWER && pickedLabel !== SKIPPED_QUESTION
			? pickedLabel
			: undefined;
	return (
		<Alert
			variant="warning"
			role="group"
			aria-label={ question.question }
			className={ styles.card }
			data-state={ isWaiting || picked || reply ? undefined : 'inactive' }
			{ ...joinedAttributes( joined ) }
		>
			<TriangleAlertIcon />
			<AlertTitle>{ question.question }</AlertTitle>
			<AlertDescription>
				<ul className={ styles.details }>
					{ question.confirmation?.details.map( ( line, index ) => (
						<li key={ index }>{ line }</li>
					) ) }
				</ul>
			</AlertDescription>
			{ isWaiting ? (
				<AlertActions>
					<Button
						variant="destructive"
						onClick={ () => onAnswer( question.question, approve.label ) }
					>
						{ approve.label }
					</Button>
					<Button onClick={ () => onAnswer( question.question, decline.label ) }>
						{ decline.label }
					</Button>
				</AlertActions>
			) : picked ? (
				<AlertActions className={ styles.answer }>
					{ picked === approve ? <CheckIcon /> : <XIcon /> }
					{ picked.label }
				</AlertActions>
			) : reply ? (
				<AlertActions className={ styles.answer }>{ reply }</AlertActions>
			) : null }
		</Alert>
	);
} );
