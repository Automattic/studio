import { SKIPPED_QUESTION, STOPPED_WITHOUT_ANSWER } from '@studio/agent/protocol/tools';
import { Button, IconButton, QuestionnaireAnswer } from '@studio/ds';
import { XIcon } from '@studio/ds/icons';
import { useReducedMotion } from '@studio/ds/hooks';
import { __ } from '@wordpress/i18n';
import { memo, useId, useLayoutEffect, useRef, useState, type ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { createStoredMap } from '@/lib/stored-map';
import { InlineMarkdown } from '@/features/chats/markdown';
import { AgentQuestion } from '@/features/chats/session-view/conversation/agent-question/agent-question';
import { scrollElementIntoViewIfNeeded } from '@/features/chats/session-view/conversation/agent-question/scroll-into-view';
import { joinedAttributes, type Joined } from '@/features/chats/session-view/conversation/joined';
import { QuestionProgress } from './question-progress';
import styles from './style.module.css';
import type { AgentQuestionRenderItem } from '@/features/chats/session-view/conversation/transcript-items';

// A turn-ending question has no waiting run to hold its answers between visits.
const replyProgress = createStoredMap< Record< string, string > | 'skipped' >(
	'studio-ui-question-progress:'
);

export interface ComposerQuestion {
	id: string;
	text: string;
	selectedAnswer?: string;
	sending?: boolean;
	current: number;
	total: number;
	answer: ( text: string ) => void | Promise< boolean >;
	skip: () => void;
}

// Keep submissions tied to the visible page without re-registering its handlers on every render.
function ComposerAnswerTarget( {
	id,
	text,
	selectedAnswer,
	sending,
	current,
	total,
	answer,
	skip,
	onChange,
}: ComposerQuestion & { onChange: ( target: ComposerQuestion | null ) => void } ) {
	const submit = useRef( { answer, skip } );
	useLayoutEffect( () => {
		submit.current = { answer, skip };
	} );
	useLayoutEffect( () => {
		onChange( {
			id,
			text,
			selectedAnswer,
			sending,
			current,
			total,
			answer: ( text ) => submit.current.answer( text ),
			skip: () => submit.current.skip(),
		} );
		return () => onChange( null );
	}, [ id, text, selectedAnswer, sending, current, total, onChange ] );
	return null;
}

function AnswerSummary( {
	questions,
	answers,
	joinedAbove,
	joinedBelow,
}: {
	questions: AgentQuestionRenderItem[];
	answers: Record< string, string >;
} & Joined ) {
	if ( ! questions.length ) return null;
	return (
		<div className={ styles.summary } { ...joinedAttributes( { joinedAbove, joinedBelow } ) }>
			<dl>
				{ questions.map( ( { key, question, entryId, answerEntryId } ) => {
					const value = answers[ question ];
					return (
						<div key={ key } data-message-id={ entryId }>
							<dt>
								<InlineMarkdown>{ question }</InlineMarkdown>
							</dt>
							<dd data-message-id={ answerEntryId }>
								{ ! value || value === SKIPPED_QUESTION ? __( 'Skipped' ) : value }
							</dd>
						</div>
					);
				} ) }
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
	questionSlot,
	onComposerQuestion,
	shownQuestion,
	onShowQuestion,
	onAnswer,
	onAnswerQuestions,
	onChooseFreeForm,
	onReply,
	onQuestionReply,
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
	questionSlot?: HTMLDivElement | null;
	onComposerQuestion?: ( target: ComposerQuestion | null ) => void;
	shownQuestion: string | null;
	onShowQuestion: ( question: string ) => void;
	onAnswer: ( question: string, label: string ) => void;
	onAnswerQuestions?: ( updates: Record< string, string > ) => Promise< boolean >;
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
	const batchId = useId();
	const [ drafts, setDrafts ] = useState< Record< string, string[] > >( {} );
	const prefersReducedMotion = useReducedMotion();
	const activeQuestionRef = useRef< HTMLFieldSetElement | null >( null );
	const shouldFocusActiveQuestionRef = useRef( false );
	const [ first ] = questions;
	const isBatch = questions.length > 1;
	const slot = isBatch ? questionSlot : null;
	const batchEntryId = isBatch && first.endsTurn ? first.entryId : undefined;
	const progressKey = batchEntryId ? sessionId + ':' + batchEntryId : undefined;
	const [ progress, setProgress ] = useState( () =>
		progressKey ? replyProgress.get( progressKey ) : undefined
	);
	const [ optimistic, setOptimistic ] = useState< Record< string, string > >( {} );
	const replyAnswers: Record< string, string > = {};
	if ( batchEntryId ) {
		for ( const q of questions ) {
			const value =
				( q.entryId ? questionReplies.get( q.entryId ) : undefined ) ??
				q.pickedLabel ??
				( progress === 'skipped' ? SKIPPED_QUESTION : progress?.[ q.question ] );
			if ( value ) replyAnswers[ q.question ] = value;
		}
	}
	// A new turn enters the transcript asynchronously. Once it appears, queue edits
	// and removals must remain authoritative.
	for ( const [ name, answer ] of Object.entries( optimistic ) ) {
		if ( replyAnswers[ name ] === answer ) {
			setOptimistic( ( previous ) => {
				const next = { ...previous };
				delete next[ name ];
				return next;
			} );
		} else {
			replyAnswers[ name ] = answer;
		}
	}
	const firstUnanswered = questions.findIndex( ( q ) => ! replyAnswers[ q.question ] );
	const [ replyIndex, setReplyIndex ] = useState( Math.max( 0, firstUnanswered ) );
	const isReplyBatch =
		isBatch && first.endsTurn && onQuestionReply && ! first.answeredInChat && firstUnanswered >= 0;
	const answers = batchEntryId ? replyAnswers : pendingAnswers;
	const pickedLabel = ( question: AgentQuestionRenderItem ) =>
		answers[ question.question ] ?? question.pickedLabel;
	const unanswered = questions.findIndex(
		( q ) => pendingQuestions.has( q.question ) && ! pendingAnswers[ q.question ]
	);
	const shownIndex = questions.findIndex( ( question ) => question.question === shownQuestion );
	const liveIndex = unanswered !== -1 && shownIndex !== -1 ? shownIndex : unanswered;
	const activeIndex = isReplyBatch ? Math.min( replyIndex, questions.length - 1 ) : liveIndex;

	useLayoutEffect( () => {
		const focus =
			shouldFocusActiveQuestionRef.current || ( slot && document.activeElement === document.body );
		shouldFocusActiveQuestionRef.current = false;
		const element = activeQuestionRef.current;
		if ( activeIndex === -1 || ! element ) return;
		if ( focus && ! element.contains( document.activeElement ) ) {
			element.focus( { preventScroll: true } );
		}
		if ( slot ) {
			slot.scrollTo?.( { top: 0 } );
			return;
		}
		const animationFrameId = window.requestAnimationFrame( () => {
			const viewport = element.closest( '[data-chat-viewport]' );
			if (
				focus ||
				( viewport &&
					element.getBoundingClientRect().top < viewport.getBoundingClientRect().bottom )
			) {
				scrollElementIntoViewIfNeeded( element, prefersReducedMotion );
			}
		} );
		return () => window.cancelAnimationFrame( animationFrameId );
	}, [ activeIndex, prefersReducedMotion, slot ] );

	if ( isReplyBatch && ! batchEntryId ) return null;

	if ( activeIndex === -1 ) {
		const saved = Object.fromEntries( questions.map( ( q ) => [ q.question, pickedLabel( q ) ] ) );
		if (
			( batchEntryId && first.answeredInChat && Object.keys( replyAnswers ).length > 0 ) ||
			questions.every(
				( q ) => saved[ q.question ] && saved[ q.question ] !== STOPPED_WITHOUT_ANSWER
			)
		) {
			return (
				<AnswerSummary
					questions={ questions }
					answers={ saved }
					joinedAbove={ joinedAbove }
					joinedBelow={ joinedBelow }
				/>
			);
		}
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
					const reply =
						entryId && ! question.answeredInChat ? questionReplies.get( entryId ) : undefined;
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
	}

	const renderPage = ( page: ReactElement ) => ( slot ? createPortal( page, slot ) : page );
	const question = questions[ activeIndex ];
	const isLastQuestion = activeIndex === questions.length - 1;
	const saved = pickedLabel( question );
	const draft = drafts[ question.key ];
	const selection =
		draft ??
		( ! saved || saved === SKIPPED_QUESTION || saved === STOPPED_WITHOUT_ANSWER
			? []
			: question.multiSelect
			? saved.split( ', ' )
			: [ saved ] );
	const customAnswer =
		! draft &&
		selection.length > 0 &&
		! selection.every( ( label ) => question.options.some( ( option ) => option.label === label ) )
			? saved
			: undefined;
	const selectedAnswer = question.multiSelect && isBatch ? draft?.join( ', ' ) : undefined;
	const goToPage = ( index: number, focus = true ) => {
		shouldFocusActiveQuestionRef.current = focus;
		if ( isReplyBatch ) {
			setReplyIndex( index );
		} else {
			onShowQuestion( questions[ index ].question );
		}
	};
	const saveSkips = ( next: Record< string, string > ) => {
		if ( ! progressKey ) return;
		const skips = Object.fromEntries(
			Object.entries( next ).filter( ( [ , answer ] ) => answer === SKIPPED_QUESTION )
		);
		if ( Object.keys( skips ).length ) replyProgress.set( progressKey, skips );
		else replyProgress.delete( progressKey );
		setProgress( skips );
	};
	const skipRemaining = () => {
		const skips = Object.fromEntries(
			questions
				.filter( ( q ) => ! pickedLabel( q ) )
				.map( ( q ) => [ q.question, SKIPPED_QUESTION ] )
		);
		if ( isReplyBatch ) {
			saveSkips( { ...replyAnswers, ...skips } );
		} else {
			void onAnswerQuestions?.( skips );
		}
	};
	const submit = ( answer: string, fromComposer = false ) => {
		const advance = () => {
			setDrafts( ( previous ) => {
				const next = { ...previous };
				delete next[ question.key ];
				return next;
			} );
			// A revision returns to the next page. New answers advance to the next
			// open question, including any passed over with the pager.
			if ( saved && ! isLastQuestion ) {
				goToPage( activeIndex + 1, ! fromComposer );
				return;
			}
			for ( let offset = 1; offset < questions.length; offset++ ) {
				const index = ( activeIndex + offset ) % questions.length;
				if ( ! pickedLabel( questions[ index ] ) ) {
					goToPage( index, ! fromComposer );
					break;
				}
			}
		};
		if ( isReplyBatch && question.entryId ) {
			const next = { ...replyAnswers, [ question.question ]: answer };
			if ( answer !== SKIPPED_QUESTION && answer !== saved ) {
				setOptimistic( ( previous ) => ( { ...previous, [ question.question ]: answer } ) );
				onQuestionReply( question.entryId, question.question, answer, 'send' );
			}
			// A previous reply has already been sent. Skipping it on a return visit keeps it intact.
			if ( answer !== SKIPPED_QUESTION || ! saved ) {
				saveSkips( next );
			}
		} else if ( onAnswerQuestions ) {
			return onAnswerQuestions( { [ question.question ]: answer } ).then( ( accepted ) => {
				if ( accepted ) advance();
				return accepted;
			} );
		} else {
			onAnswer( question.question, answer );
		}
		advance();
	};
	const showContinue = question.multiSelect && ( ! isBatch || ! ( slot && onComposerQuestion ) );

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
			selectedLabels={ customAnswer ? [] : selection }
			onSelectionChange={ ( labels ) => {
				if ( ! question.multiSelect && labels.length ) {
					void submit( labels[ 0 ] );
				} else {
					setDrafts( ( previous ) => ( { ...previous, [ question.key ]: labels } ) );
				}
			} }
			onChooseFreeForm={ () => onChooseFreeForm( question.question ) }
			showWriteAnswer={ ! isBatch }
			sending={ sending }
			inTray={ !! slot }
			footer={
				<>
					{ onComposerQuestion && (
						<ComposerAnswerTarget
							id={ ( batchEntryId ?? requestId ?? batchId ) + ':' + activeIndex }
							text={ question.question }
							selectedAnswer={ selectedAnswer }
							sending={ sending }
							current={ activeIndex + 1 }
							total={ questions.length }
							onChange={ onComposerQuestion }
							skip={ () => submit( SKIPPED_QUESTION ) }
							answer={ ( text ) => submit( text, true ) }
						/>
					) }
					{ customAnswer && <QuestionnaireAnswer>{ customAnswer }</QuestionnaireAnswer> }
					<div className={ styles.questionFooter }>
						{ isBatch && (
							<QuestionProgress
								current={ activeIndex + 1 }
								total={ questions.length }
								onBack={ activeIndex > 0 ? () => goToPage( activeIndex - 1 ) : undefined }
								onNext={ ! isLastQuestion ? () => goToPage( activeIndex + 1 ) : undefined }
							/>
						) }
						{ slot && onComposerQuestion ? (
							<IconButton
								variant="muted-ghost"
								icon={ <XIcon /> }
								label={ __( 'Skip remaining questions' ) }
								onClick={ skipRemaining }
							/>
						) : (
							<Button
								className={ styles.skip }
								variant={ isBatch || showContinue ? 'ghost' : 'outline' }
								onClick={ () => submit( SKIPPED_QUESTION ) }
							>
								{ __( 'Skip' ) }
							</Button>
						) }
						{ showContinue && (
							<Button
								disabled={ ! selection.length }
								onClick={ () => void submit( selection.join( ', ' ) ) }
							>
								{ __( 'Continue' ) }
							</Button>
						) }
					</div>
				</>
			}
			joinedAbove={ joinedAbove }
			joinedBelow={ joinedBelow }
		/>
	);
	const page = renderPage(
		<div
			className={ styles.questionBatch }
			data-composer-question={ !! slot || undefined }
			data-pending-decision={ ! isReplyBatch || undefined }
			data-paged={ isBatch || undefined }
			aria-busy={ sending || undefined }
			{ ...joinedAttributes( { joinedAbove, joinedBelow } ) }
		>
			{ sending && <span role="status">{ __( 'Sending answer…' ) }</span> }
			{ activeQuestion }
		</div>
	);
	if ( ! isBatch ) return page;
	return (
		<>
			<AnswerSummary
				questions={ questions.filter(
					( q, index ) => index !== activeIndex && answers[ q.question ]
				) }
				answers={ answers }
				joinedAbove={ joinedAbove }
				joinedBelow={ joinedBelow }
			/>
			{ page }
		</>
	);
} );
