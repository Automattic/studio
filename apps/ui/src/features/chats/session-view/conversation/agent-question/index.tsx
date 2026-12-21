import {
	formatQuestionAnswers,
	recommendedResponse,
} from '@studio/agent/protocol/sessions/question-answer';
import {
	SKIPPED_QUESTION,
	STOPPED_WITHOUT_ANSWER,
	USE_RECOMMENDATION,
} from '@studio/agent/protocol/tools';
import { __, sprintf } from '@wordpress/i18n';
import { memo, useState } from 'react';
import { createStoredMap } from '@/lib/stored-map';
import { InlineMarkdown } from '@/features/chats/markdown';
import { joinedAttributes, type Joined } from '@/features/chats/session-view/conversation/joined';
import { readQuestionAnswers, type AgentQuestionRenderItem } from '../transcript-items';
import { AgentQuestion } from './agent-question';
import { InlineQuestions } from './inline-questions';
import styles from './style.module.css';
import type { QuestionCountdown } from '@/data/agent-runs/store';

// A turn-ending question has no waiting run to hold its answers between visits.
const replyProgress = createStoredMap< Record< string, string > | 'skipped' >(
	'studio-ui-question-progress:'
);

export interface QuestionReply {
	text: string;
	recommendedAnswers?: number[];
}

function answerLabel( item: AgentQuestionRenderItem, value: string, recommended = false ) {
	if ( ! value || value === SKIPPED_QUESTION ) return __( 'Skipped' );
	const first = item.options[ 0 ]?.label;
	const used = item.endsTurn
		? ( item.usedRecommendation || recommended ) && value === first
		: value === USE_RECOMMENDATION;
	return item.recommendationId && first && used
		? sprintf(
				// translators: %s is the option selected by skipping the question.
				__( '%s (Used recommendation)' ),
				first
		  )
		: value;
}

function AnswerSummary( {
	questions,
	answers,
	recommendedAnswers,
	joinedAbove,
	joinedBelow,
}: {
	questions: AgentQuestionRenderItem[];
	answers: Record< string, string >;
	recommendedAnswers?: number[];
} & Joined ) {
	if ( ! questions.length ) return null;
	return (
		<div className={ styles.summary } { ...joinedAttributes( { joinedAbove, joinedBelow } ) }>
			<dl>
				{ questions.map( ( item, index ) => (
					<div key={ item.key } data-message-id={ item.entryId }>
						<dt>
							<InlineMarkdown>{ item.question }</InlineMarkdown>
						</dt>
						<dd data-message-id={ item.answerEntryId }>
							{ answerLabel(
								item,
								answers[ item.question ],
								recommendedAnswers?.includes( index )
							) }
						</dd>
					</div>
				) ) }
			</dl>
		</div>
	);
}

export const AgentQuestionBatch = memo( function AgentQuestionBatch( {
	sessionId,
	requestId,
	questions,
	sending,
	pendingQuestions,
	pendingAnswers,
	onAnswer,
	onAnswerQuestions,
	onReply,
	onQuestionReply,
	questionCountdown,
	onQuestionInteraction,
	questionReplies,
	joinedAbove,
	joinedBelow,
}: {
	sessionId: string;
	requestId?: string;
	questions: AgentQuestionRenderItem[];
	sending?: boolean;
	pendingQuestions: Set< string >;
	pendingAnswers: Record< string, string >;
	onAnswer: ( question: string, label: string ) => void;
	onAnswerQuestions?: ( updates: Record< string, string > ) => Promise< boolean >;
	onReply?: ( entryId: string, text: string ) => void;
	questionCountdown?: QuestionCountdown;
	onQuestionInteraction?: () => void;
	onQuestionReply?: (
		entryId: string,
		question: string,
		answer: string,
		action: 'draft' | 'send',
		recommendedAnswers?: number[]
	) => void;
	questionReplies: ReadonlyMap< string, QuestionReply >;
} & Joined ) {
	const [ drafts, setDrafts ] = useState< Record< string, string[] > >( {} );
	const [ first ] = questions;
	const batchEntryId = first.endsTurn ? first.entryId : undefined;
	const progressKey = batchEntryId ? sessionId + ':' + batchEntryId : undefined;
	const [ progress, setProgress ] = useState( () =>
		progressKey ? replyProgress.get( progressKey ) : undefined
	);
	const [ submitted, setSubmitted ] = useState< QuestionReply >();
	const pendingReply = batchEntryId ? questionReplies.get( batchEntryId ) : undefined;
	// Once the reply reaches the queue or the transcript, edits and removals there win.
	if ( submitted && ( pendingReply || first.answerEntryId ) ) setSubmitted( undefined );
	const batchReply = pendingReply ?? submitted;
	const queued =
		batchReply && questions.length > 1
			? readQuestionAnswers( questions, batchReply.text )
			: undefined;
	const answers: Record< string, string > = {};
	for ( const q of questions ) {
		const value = batchEntryId
			? queued?.[ q.question ] ??
			  ( q.entryId ? questionReplies.get( q.entryId )?.text : undefined ) ??
			  q.pickedLabel ??
			  ( q === first ? submitted?.text : undefined ) ??
			  ( progress === 'skipped' ? SKIPPED_QUESTION : progress?.[ q.question ] )
			: pendingAnswers[ q.question ] ?? q.pickedLabel;
		if ( value ) answers[ q.question ] = value;
	}

	const firstOpen = questions.findIndex( ( q ) =>
		first.endsTurn
			? ! answers[ q.question ]
			: pendingQuestions.has( q.question ) && ! pendingAnswers[ q.question ]
	);
	const canReply = first.endsTurn && onQuestionReply && ! first.answeredInChat;
	if ( canReply && ! batchEntryId ) return null;

	if ( firstOpen !== -1 && ( ! first.endsTurn || canReply ) ) {
		const submit = ( values: Record< string, string >, useRecommendations: boolean ) => {
			if ( batchEntryId && progressKey && onQuestionReply ) {
				if ( useRecommendations ) {
					const { text, recommendedAnswers } = recommendedResponse( questions, values );
					setSubmitted( { text, recommendedAnswers } );
					onQuestionReply( batchEntryId, first.question, text, 'send', recommendedAnswers );
					return;
				}
				const picked = questions.flatMap( ( { question } ) =>
					values[ question ] === SKIPPED_QUESTION
						? []
						: [ { question, answer: values[ question ] } ]
				);
				if ( picked.length === 0 ) {
					replyProgress.set( progressKey, 'skipped' );
					setProgress( 'skipped' );
					return;
				}
				const message = questions.length > 1 ? formatQuestionAnswers( picked ) : picked[ 0 ].answer;
				setSubmitted( { text: message } );
				onQuestionReply( batchEntryId, first.question, message, 'send' );
				return;
			}
			if ( useRecommendations ) values = { [ first.question ]: USE_RECOMMENDATION };
			if ( onAnswerQuestions ) return onAnswerQuestions( values );
			for ( const [ question, answer ] of Object.entries( values ) ) onAnswer( question, answer );
		};
		const id = requestId ?? first.entryId;
		return (
			<InlineQuestions
				questions={ questions }
				initialPage={ firstOpen }
				answers={ answers }
				draftKey={ id ? sessionId + ':' + id : undefined }
				sending={ sending }
				onSubmit={ submit }
				deadline={
					questionCountdown && questionCountdown.id === first.recommendationId
						? questionCountdown.deadline
						: undefined
				}
				onInteraction={ onQuestionInteraction }
				joinedAbove={ joinedAbove }
				joinedBelow={ joinedBelow }
			/>
		);
	}

	if (
		( batchEntryId && first.answeredInChat && Object.keys( answers ).length > 0 ) ||
		questions.every(
			( q ) => answers[ q.question ] && answers[ q.question ] !== STOPPED_WITHOUT_ANSWER
		)
	) {
		return (
			<AnswerSummary
				questions={ questions }
				answers={ answers }
				recommendedAnswers={ batchReply?.recommendedAnswers }
				joinedAbove={ joinedAbove }
				joinedBelow={ joinedBelow }
			/>
		);
	}
	return (
		<div className={ styles.questionBatch } { ...joinedAttributes( { joinedAbove, joinedBelow } ) }>
			{ questions.map( ( question, index ) => {
				const { entryId } = question;
				const saved = answers[ question.question ];
				const unanswered =
					! saved || saved === SKIPPED_QUESTION || saved === STOPPED_WITHOUT_ANSWER;
				const reply =
					entryId && ! question.answeredInChat ? questionReplies.get( entryId )?.text : undefined;
				const showOptions =
					!! onQuestionReply &&
					unanswered &&
					!! question.options.length &&
					! question.answeredInChat;
				const isInteractive = !! entryId && showOptions && ! reply;
				const selection = drafts[ question.key ];

				return (
					<AgentQuestion
						key={ question.key }
						entryId={ entryId }
						question={ question.question }
						options={ question.options }
						multiSelect={ question.multiSelect }
						isInteractive={ isInteractive }
						showUnansweredOptions={ showOptions }
						answeredInChat={ question.answeredInChat }
						pickedLabel={ unanswered ? reply ?? saved : saved }
						selectedLabels={ selection }
						onSelectionChange={ ( labels ) => {
							if ( question.multiSelect ) {
								setDrafts( ( previous ) => ( { ...previous, [ question.key ]: labels } ) );
							}
							if ( entryId && isInteractive ) {
								onQuestionReply?.(
									entryId,
									question.question,
									labels.join( ', ' ),
									question.multiSelect ? 'draft' : 'send'
								);
							}
						} }
						onChooseFreeForm={
							entryId && onReply ? () => onReply( entryId, question.question ) : undefined
						}
						joinedAbove={ joinedAbove || index > 0 }
						joinedBelow={ joinedBelow || index < questions.length - 1 }
					/>
				);
			} ) }
		</div>
	);
} );
