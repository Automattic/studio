import {
	formatQuestionAnswers,
	parseQuestionAnswers,
} from '@studio/agent/protocol/sessions/question-answer';
import { SKIPPED_QUESTION, STOPPED_WITHOUT_ANSWER } from '@studio/agent/protocol/tools';
import { Button } from '@studio/ds';
import { useReducedMotion } from '@studio/ds/hooks';
import { __ } from '@wordpress/i18n';
import { Fragment, type ReactNode, memo, useEffect, useRef, useState } from 'react';
import { AgentQuestion } from '@/features/chats/session-view/conversation/agent-question/agent-question';
import { scrollElementIntoViewIfNeeded } from '@/features/chats/session-view/conversation/agent-question/scroll-into-view';
import { joinedAttributes, type Joined } from '@/features/chats/session-view/conversation/joined';
import { QuestionProgress } from './question-progress';
import styles from './style.module.css';
import type { AgentQuestionRenderItem } from '@/features/chats/session-view/conversation/transcript-items';

export const AgentQuestionBatch = memo( function AgentQuestionBatch( {
	questions,
	pendingQuestions,
	pendingAnswers,
	freeFormQuestion,
	shownQuestion,
	onShowQuestion,
	onAnswer,
	onChooseFreeForm,
	onReply,
	onQuestionReply,
	questionReplies,
	renderReplyCount,
	joinedAbove,
	joinedBelow,
}: {
	questions: AgentQuestionRenderItem[];
	pendingQuestions: Set< string >;
	pendingAnswers: Record< string, string >;
	freeFormQuestion: string | null;
	shownQuestion: string | null;
	onShowQuestion: ( question: string ) => void;
	onAnswer: ( question: string, label: string ) => void;
	onChooseFreeForm: ( question: string ) => void;
	onReply?: ( entryId: string, text: string ) => void;
	onQuestionReply?: (
		entryId: string,
		question: string,
		answer: string,
		action: 'draft' | 'send'
	) => void;
	renderReplyCount: ( entryId?: string ) => ReactNode;
	questionReplies: ReadonlyMap< string, string >;
} & Joined ) {
	const [ drafts, setDrafts ] = useState< Record< string, string[] > >( {} );
	const prefersReducedMotion = useReducedMotion();
	const activeQuestionRef = useRef< HTMLFieldSetElement | null >( null );
	const shouldFocusActiveQuestionRef = useRef( false );
	const pickedLabel = ( question: AgentQuestionRenderItem ) =>
		pendingAnswers[ question.question ] ?? question.pickedLabel;
	const unanswered = questions
		.map( ( question, index ) =>
			pendingQuestions.has( question.question ) && ! pendingAnswers[ question.question ]
				? index
				: -1
		)
		.filter( ( index ) => index !== -1 );
	const isActive = unanswered.length > 0;
	const shownIndex = questions.findIndex( ( question ) => question.question === shownQuestion );
	const activeIndex = isActive ? ( shownIndex === -1 ? unanswered[ 0 ] : shownIndex ) : -1;

	useEffect( () => {
		if ( activeIndex === -1 ) {
			shouldFocusActiveQuestionRef.current = false;
			return;
		}
		const animationFrameId = window.requestAnimationFrame( () => {
			const element = activeQuestionRef.current;
			if ( element ) {
				scrollElementIntoViewIfNeeded( element, prefersReducedMotion );
				if ( shouldFocusActiveQuestionRef.current ) {
					element.focus( { preventScroll: true } );
					shouldFocusActiveQuestionRef.current = false;
				}
			}
		} );
		return () => window.cancelAnimationFrame( animationFrameId );
	}, [ activeIndex, prefersReducedMotion ] );

	if ( ! isActive ) {
		// Several questions that ended the turn are answered together, in one message.
		const [ first ] = questions;
		const batchEntryId = questions.length > 1 && first.endsTurn ? first.entryId : undefined;
		const batchReply = batchEntryId ? questionReplies.get( batchEntryId ) : undefined;
		const parsedAnswers =
			batchReply === undefined
				? undefined
				: parseQuestionAnswers(
						batchReply,
						questions.map( ( question ) => question.question )
				  );
		// A reply to the first question in the user's own words has no line per question.
		const batchAnswers =
			parsedAnswers && batchReply && ! Object.keys( parsedAnswers ).length
				? { [ first.question ]: batchReply }
				: parsedAnswers;
		const picked = questions.filter( ( question ) => drafts[ question.key ]?.length );
		const canSendBatch = !! batchEntryId && ! batchAnswers && !! onQuestionReply;
		return (
			<div
				className={ styles.questionBatch }
				{ ...joinedAttributes( { joinedAbove, joinedBelow } ) }
			>
				{ questions.map( ( question, index ) => {
					const { entryId } = question;
					const saved = pickedLabel( question );
					const unanswered =
						! saved || saved === SKIPPED_QUESTION || saved === STOPPED_WITHOUT_ANSWER;
					const reply = batchEntryId
						? batchAnswers?.[ question.question ]
						: entryId
						? questionReplies.get( entryId )
						: undefined;
					const settled = question.answeredInChat || ( !! batchAnswers && ! reply );
					const showOptions =
						!! onQuestionReply && unanswered && !! question.options.length && ! settled;
					const isInteractive = !! entryId && showOptions && ! reply;
					const selection = drafts[ question.key ];
					const isLast = index === questions.length - 1;
					return (
						<Fragment key={ question.key }>
							<AgentQuestion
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
									if ( question.multiSelect || batchEntryId ) {
										setDrafts( ( previous ) => ( { ...previous, [ question.key ]: labels } ) );
									}
									if ( entryId && isInteractive && ! batchEntryId ) {
										onQuestionReply?.(
											entryId,
											question.question,
											labels.join( ', ' ),
											question.multiSelect ? 'draft' : 'send'
										);
									}
								} }
								onChooseFreeForm={ () => entryId && onReply?.( entryId, question.question ) }
								footer={
									canSendBatch && isLast ? (
										<div className={ styles.questionFooter }>
											<Button
												disabled={ ! picked.length }
												onClick={ () =>
													onQuestionReply?.(
														batchEntryId,
														first.question,
														formatQuestionAnswers(
															picked.map( ( answered ) => ( {
																question: answered.question,
																answer: drafts[ answered.key ].join( ', ' ),
															} ) )
														),
														'send'
													)
												}
											>
												{ __( 'Send answers' ) }
											</Button>
										</div>
									) : null
								}
								joinedAbove={ joinedAbove || index > 0 }
								joinedBelow={ joinedBelow || index < questions.length - 1 }
							/>
							{ renderReplyCount( entryId ) }
						</Fragment>
					);
				} ) }
			</div>
		);
	}

	const question = questions[ activeIndex ];
	const saved = pickedLabel( question );
	const draft = drafts[ question.key ];
	const selection =
		draft ??
		( ! saved || saved === SKIPPED_QUESTION || saved === STOPPED_WITHOUT_ANSWER
			? []
			: question.multiSelect
			? saved.split( ', ' )
			: [ saved ] );
	const isBatch = questions.length > 1;
	const isLastQuestion = activeIndex === questions.length - 1;
	const canGoNext =
		! isLastQuestion && pendingAnswers[ question.question ] !== undefined && ! draft?.length;
	const goToPage = ( index: number ) => {
		shouldFocusActiveQuestionRef.current = true;
		onShowQuestion( questions[ index ].question );
	};
	const submit = ( answer: string ) => {
		setDrafts( ( previous ) => {
			const next = { ...previous };
			delete next[ question.key ];
			return next;
		} );
		onAnswer( question.question, answer );
		if ( ! isLastQuestion ) goToPage( activeIndex + 1 );
	};
	let forward: { label: string; onClick: () => void; disabled?: boolean } | undefined;
	if ( canGoNext ) {
		forward = { label: __( 'Next' ), onClick: () => goToPage( activeIndex + 1 ) };
	} else if ( question.multiSelect && ( selection.length || ! isBatch ) ) {
		forward = {
			label: isLastQuestion ? __( 'Continue' ) : __( 'Next' ),
			onClick: () => submit( selection.join( ', ' ) ),
			disabled: ! selection.length,
		};
	} else if ( isBatch ) {
		forward = { label: __( 'Skip' ), onClick: () => submit( SKIPPED_QUESTION ) };
	}

	const activeQuestion = (
		<AgentQuestion
			key={ question.key }
			entryId={ question.entryId }
			ref={ activeQuestionRef }
			tabIndex={ -1 }
			question={ question.question }
			options={ question.options }
			multiSelect={ question.multiSelect }
			isInteractive
			pickedLabel={ saved }
			selectedLabels={ selection }
			onSelectionChange={ ( labels ) => {
				if ( ! question.multiSelect && labels.length ) {
					submit( labels[ 0 ] );
				} else {
					setDrafts( ( previous ) => ( { ...previous, [ question.key ]: labels } ) );
				}
			} }
			freeFormActive={ freeFormQuestion === question.question }
			onChooseFreeForm={ () => onChooseFreeForm( question.question ) }
			footer={
				forward ? (
					<div className={ styles.questionFooter }>
						{ activeIndex > 0 ? (
							<Button onClick={ () => goToPage( activeIndex - 1 ) }>{ __( 'Back' ) }</Button>
						) : null }
						<Button
							className={ styles.forward }
							disabled={ forward.disabled }
							onClick={ forward.onClick }
						>
							{ forward.label }
						</Button>
					</div>
				) : null
			}
			joinedAbove={ joinedAbove }
			joinedBelow={ joinedBelow }
		/>
	);
	return (
		<div className={ styles.questionBatch } { ...joinedAttributes( { joinedAbove, joinedBelow } ) }>
			{ isBatch && <QuestionProgress current={ activeIndex + 1 } total={ questions.length } /> }
			{ activeQuestion }
		</div>
	);
} );
