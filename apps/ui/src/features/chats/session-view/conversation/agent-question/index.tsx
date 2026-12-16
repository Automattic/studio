import {
	formatQuestionAnswers,
	parseQuestionAnswers,
} from '@studio/agent/protocol/sessions/question-answer';
import { SKIPPED_QUESTION, STOPPED_WITHOUT_ANSWER } from '@studio/agent/protocol/tools';
import { Button, Textarea } from '@studio/ds';
import { useReducedMotion } from '@studio/ds/hooks';
import { __, sprintf } from '@wordpress/i18n';
import { memo, useEffect, useRef, useState } from 'react';
import { AgentQuestion } from '@/features/chats/session-view/conversation/agent-question/agent-question';
import { scrollElementIntoViewIfNeeded } from '@/features/chats/session-view/conversation/agent-question/scroll-into-view';
import { joinedAttributes, type Joined } from '@/features/chats/session-view/conversation/joined';
import styles from './style.module.css';
import type { AgentQuestionRenderItem } from '@/features/chats/session-view/conversation/transcript-items';

export const AgentQuestionBatch = memo( function AgentQuestionBatch( {
	questions,
	sending,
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
	joinedAbove,
	joinedBelow,
}: {
	questions: AgentQuestionRenderItem[];
	sending?: boolean;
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
	questionReplies: ReadonlyMap< string, string >;
} & Joined ) {
	const [ drafts, setDrafts ] = useState< Record< string, string[] > >( {} );
	const [ review, setReview ] = useState< string | null >( null );
	const [ typed, setTyped ] = useState< Record< string, string > >( {} );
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
				const viewport = element.closest( '[data-chat-viewport]' );
				if (
					shouldFocusActiveQuestionRef.current ||
					( viewport &&
						element.getBoundingClientRect().top < viewport.getBoundingClientRect().bottom )
				) {
					scrollElementIntoViewIfNeeded( element, prefersReducedMotion );
				}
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
					);
				} ) }
			</div>
		);
	}

	const question = questions[ activeIndex ];
	const writing = freeFormQuestion === question.question;
	const answer = typed[ question.key ] ?? '';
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
		if ( isBatch && isLastQuestion ) {
			if ( ! writing && ! question.multiSelect )
				setDrafts( ( previous ) => ( { ...previous, [ question.key ]: [ answer ] } ) );
			setReview( answer );
			return;
		}

		setDrafts( ( previous ) => {
			const next = { ...previous };
			delete next[ question.key ];
			return next;
		} );
		onAnswer( question.question, answer );
		if ( ! isLastQuestion ) goToPage( activeIndex + 1 );
	};
	let forward: { label: string; onClick: () => void; disabled?: boolean } | undefined;
	if ( writing ) {
		forward = {
			label: isBatch ? __( 'Next' ) : __( 'Send answer' ),
			disabled: ! answer.trim(),
			onClick: () => submit( answer.trim() ),
		};
	} else if ( canGoNext ) {
		forward = { label: __( 'Next' ), onClick: () => goToPage( activeIndex + 1 ) };
	} else if ( question.multiSelect && ( selection.length || ! isBatch ) ) {
		forward = {
			label: isBatch ? __( 'Next' ) : __( 'Continue' ),
			onClick: () => submit( selection.join( ', ' ) ),
			disabled: ! selection.length,
		};
	}

	if ( review !== null && isLastQuestion ) {
		return (
			<div
				className={ styles.review }
				data-pending-decision
				role="group"
				aria-label={ __( 'Review answers' ) }
			>
				<dl>
					{ questions.map( ( q, i ) => {
						const value = i === activeIndex ? review : pendingAnswers[ q.question ];
						return (
							<div key={ q.key }>
								<dt>{ q.question }</dt>
								<dd>{ value === SKIPPED_QUESTION ? __( 'Skipped' ) : value }</dd>
							</div>
						);
					} ) }
				</dl>
				<div className={ styles.questionFooter }>
					<Button
						disabled={ sending }
						onClick={ () => {
							setReview( null );
							if ( ! writing ) goToPage( activeIndex );
						} }
					>
						{ __( 'Back' ) }
					</Button>
					<Button
						variant="accent"
						disabled={ sending }
						onClick={ () => onAnswer( question.question, review ) }
					>
						{ sending ? __( 'Sending…' ) : __( 'Send answers' ) }
					</Button>
				</div>
			</div>
		);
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
				if ( writing && labels.length ) onShowQuestion( question.question );
				if ( ! question.multiSelect && labels.length ) {
					submit( labels[ 0 ] );
				} else {
					setDrafts( ( previous ) => ( { ...previous, [ question.key ]: labels } ) );
				}
			} }
			freeFormActive={ freeFormQuestion === question.question }
			onChooseFreeForm={ () => onChooseFreeForm( question.question ) }
			footer={
				<>
					{ writing && (
						<Textarea
							autoFocus
							aria-label={ __( 'Your answer' ) }
							placeholder={ __( 'Your answer' ) }
							value={ answer }
							onChange={ ( e ) => setTyped( { ...typed, [ question.key ]: e.target.value } ) }
							onKeyDown={ ( e ) => {
								e.stopPropagation();
								if ( e.key === 'Enter' && ! e.shiftKey && ! e.nativeEvent.isComposing ) {
									e.preventDefault();
									if ( answer.trim() ) submit( answer.trim() );
								}
							} }
						/>
					) }
					<div className={ styles.questionFooter }>
						{ activeIndex > 0 && (
							<Button onClick={ () => goToPage( activeIndex - 1 ) }>{ __( 'Back' ) }</Button>
						) }
						<Button
							className={ styles.skip }
							variant={ forward ? 'ghost' : 'outline' }
							onClick={ () => submit( SKIPPED_QUESTION ) }
						>
							{ __( 'Skip' ) }
						</Button>
						{ forward && (
							<Button disabled={ forward.disabled } onClick={ forward.onClick }>
								{ forward.label }
							</Button>
						) }
					</div>
				</>
			}
			joinedAbove={ joinedAbove }
			joinedBelow={ joinedBelow }
		/>
	);
	return (
		<div
			className={ styles.questionBatch }
			data-pending-decision
			{ ...joinedAttributes( { joinedAbove, joinedBelow } ) }
		>
			{ isBatch && (
				<span className={ styles.progress } role="status">
					{ sprintf(
						/* translators: 1: current question, 2: batch size. */
						__( 'Question %1$d of %2$d' ),
						activeIndex + 1,
						questions.length
					) }
				</span>
			) }
			{ sending ? <span role="status">{ __( 'Sending answer…' ) }</span> : activeQuestion }
		</div>
	);
} );
