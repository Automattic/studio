import { SKIPPED_QUESTION, STOPPED_WITHOUT_ANSWER } from '@studio/agent/protocol/tools';
import { Button, Questionnaire, QuestionnaireDescription, QuestionnaireTitle } from '@studio/ds';
import { CheckIcon, XIcon } from '@studio/ds/icons';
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

	const details = question.confirmation?.details ?? [];
	return (
		<div className={ styles.card } { ...joinedAttributes( joined ) }>
			<div
				className={ styles.bubble }
				data-waiting={ isWaiting || undefined }
				{ ...joinedAttributes( joined ) }
			>
				<Questionnaire variant="message" aria-label={ question.question }>
					<QuestionnaireTitle className={ styles.title }>{ question.question }</QuestionnaireTitle>
					{ details.length === 1 && (
						<QuestionnaireDescription>{ details[ 0 ] }</QuestionnaireDescription>
					) }
					{ details.length > 1 && (
						<ul className={ styles.details }>
							{ details.map( ( line, index ) => (
								<li key={ index }>{ line }</li>
							) ) }
						</ul>
					) }
					{ isWaiting ? (
						<div className={ styles.footer }>
							<Button
								variant="muted"
								onClick={ () => onAnswer( question.question, decline.label ) }
							>
								{ decline.label }
							</Button>
							<Button
								variant="destructive"
								onClick={ () => onAnswer( question.question, approve.label ) }
							>
								{ approve.label }
							</Button>
						</div>
					) : picked ? (
						<span className={ styles.result }>
							{ picked === approve ? <CheckIcon /> : <XIcon /> }
							{ picked.label }
						</span>
					) : reply ? (
						<span className={ styles.result }>{ reply }</span>
					) : null }
				</Questionnaire>
			</div>
		</div>
	);
} );
