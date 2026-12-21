import {
	findOwnFreeFormOptionLabel,
	SKIPPED_QUESTION,
	STOPPED_WITHOUT_ANSWER,
} from '@studio/agent/protocol/tools';
import { Button, IconButton, VisuallyHidden } from '@studio/ds';
import { ArrowRightIcon, ArrowUpIcon } from '@studio/ds/icons';
import { useReducedMotion } from '@studio/ds/hooks';
import { __, sprintf } from '@wordpress/i18n';
import { useEffect, useRef, useState } from 'react';
import { isImeComposing } from '@/lib/keyboard';
import { createStoredMap } from '@/lib/stored-map';
import { joinedAttributes, type Joined } from '../joined';
import { AgentQuestion } from './agent-question';
import { QuestionProgress } from './question-progress';
import { scrollElementIntoViewIfNeeded } from './scroll-into-view';
import styles from './style.module.css';
import type { AgentQuestionRenderItem } from '../transcript-items';

type Draft = { choices?: string[]; text?: string; skipped?: boolean };
type Drafts = Record< string, Draft >;
const savedDrafts = createStoredMap< Drafts >( 'studio-ui-inline-questions:', { delayMs: 500 } );

function fromAnswer( question: AgentQuestionRenderItem, answer?: string ): Draft {
	if ( ! answer || answer === STOPPED_WITHOUT_ANSWER ) return {};
	if ( answer === SKIPPED_QUESTION ) return { skipped: true };
	const choices = question.multiSelect ? answer.split( ', ' ) : [ answer ];
	return choices.every( ( label ) => question.options.some( ( option ) => option.label === label ) )
		? { choices }
		: { text: answer };
}

function getAnswer( draft: Draft ) {
	if ( draft.skipped ) return SKIPPED_QUESTION;
	return [ ...( draft.choices ?? [] ), draft.text?.trim() ].filter( Boolean ).join( ', ' );
}

function SkipButton( { deadline, onClick }: { deadline?: number; onClick: () => void } ) {
	const [ now, setNow ] = useState( Date.now );
	useEffect( () => {
		if ( ! deadline ) return;
		const timer = window.setInterval( () => setNow( Date.now() ), 1000 );
		return () => window.clearInterval( timer );
	}, [ deadline ] );
	return (
		<Button variant="muted" onClick={ onClick }>
			{ deadline
				? sprintf(
						// translators: %d is the number of seconds before the recommended answers are used.
						__( 'Skip (%ds)' ),
						Math.max( 0, Math.ceil( ( deadline - now ) / 1000 ) )
				  )
				: __( 'Skip' ) }
		</Button>
	);
}

export function InlineQuestions( {
	questions,
	initialPage,
	answers,
	draftKey,
	sending,
	onSubmit,
	deadline,
	onInteraction,
	...joined
}: {
	questions: AgentQuestionRenderItem[];
	initialPage: number;
	answers: Record< string, string >;
	draftKey?: string;
	sending?: boolean;
	onSubmit: (
		answers: Record< string, string >,
		useRecommendations: boolean
	) => Promise< boolean > | void;
	deadline?: number;
	onInteraction?: () => void;
} & Joined ) {
	const [ page, setPage ] = useState( initialPage );
	const [ drafts, setDrafts ] = useState< Drafts >(
		() => ( draftKey && savedDrafts.get( draftKey ) ) || {}
	);
	const group = useRef< HTMLFieldSetElement >( null );
	const field = useRef< HTMLTextAreaElement >( null );
	const focusRequested = useRef( false );
	const reducedMotion = useReducedMotion();
	const index = Math.min( page, questions.length - 1 );
	const current = questions[ index ];
	const { question, multiSelect } = current;
	const freeForm = findOwnFreeFormOptionLabel( current.options );
	const options = current.options.filter( ( option ) => option.label !== freeForm );
	const batch = questions.length > 1;
	const recommended =
		!! current.recommendationId &&
		( ! batch || !! current.endsTurn ) &&
		questions.every(
			( q ) =>
				q.recommendationId === current.recommendationId && ! q.confirmation && q.options[ 0 ]?.label
		);
	const values = questions.map(
		( item ) => drafts[ item.question ] ?? fromAnswer( item, answers[ item.question ] )
	);
	const draft = values[ index ];
	const openEnded = options.length === 0;
	const answer = getAnswer( draft );
	const otherOpen = values.findIndex( ( value, i ) => i !== index && ! getAnswer( value ) );
	const last = index === questions.length - 1;
	const canFinish = otherOpen === -1 && ( last || !! answer );
	const next = last ? otherOpen : index + 1;

	useEffect( () => {
		const element = group.current;
		if ( ! element ) return;
		const changed = focusRequested.current;
		focusRequested.current = false;
		if ( changed || document.activeElement === document.body ) {
			const target = openEnded || field.current?.value ? field.current : element;
			target?.focus( { preventScroll: true } );
		}
		const frame = requestAnimationFrame( () => {
			const viewport = element.closest( '[data-chat-viewport]' );
			if (
				changed ||
				( viewport &&
					element.getBoundingClientRect().top < viewport.getBoundingClientRect().bottom )
			) {
				scrollElementIntoViewIfNeeded( element, reducedMotion );
			}
		} );
		return () => cancelAnimationFrame( frame );
	}, [ index, reducedMotion, openEnded ] );

	function goTo( target: number ) {
		onInteraction?.();
		focusRequested.current = true;
		setPage( target );
	}

	function update( value: Draft ) {
		onInteraction?.();
		const updated = { ...drafts, [ question ]: value };
		setDrafts( updated );
		if ( draftKey ) savedDrafts.set( draftKey, updated );
	}

	async function send( value = draft, useRecommendations = false ) {
		const result = Object.fromEntries(
			questions.map( ( item, i ) => [
				item.question,
				getAnswer( i === index ? value : values[ i ] ),
			] )
		);
		if ( sending || ( ! useRecommendations && ! Object.values( result ).every( Boolean ) ) ) return;
		onInteraction?.();
		const accepted = await onSubmit( result, useRecommendations );
		if ( accepted !== false && draftKey ) savedDrafts.delete( draftKey );
	}

	function skip() {
		if ( recommended ) {
			void send( draft, true );
			return;
		}
		const skipped = { skipped: true };
		if ( values.every( ( value, i ) => i === index || value.skipped ) ) {
			void send( skipped );
			return;
		}
		update( skipped );
		if ( next !== -1 ) goTo( next );
	}

	function proceed() {
		if ( ! answer || sending ) return;
		if ( canFinish ) void send();
		else goTo( next );
	}

	return (
		<div
			className={ styles.questionBatch }
			data-inline-question
			data-pending-decision={ ! current.endsTurn || undefined }
			aria-busy={ sending || undefined }
			{ ...joinedAttributes( joined ) }
		>
			{ sending && <VisuallyHidden role="status">{ __( 'Sending answer…' ) }</VisuallyHidden> }
			<AgentQuestion
				key={ current.key }
				entryId={ current.entryId }
				ref={ group }
				tabIndex={ -1 }
				question={ question }
				options={ options }
				multiSelect={ multiSelect }
				isInteractive
				recommended={ recommended }
				onInteraction={ onInteraction }
				sending={ sending }
				pickedLabel={ undefined }
				selectedLabels={ draft.choices }
				onSelectionChange={ ( choices ) => {
					const selection = { choices, text: multiSelect ? draft.text : undefined };
					update( selection );
					if ( multiSelect ) return;
					if ( ! batch ) void send( selection );
					else if ( ! last ) goTo( index + 1 );
				} }
				answerField={ {
					ref: field,
					value: draft.text ?? '',
					onCompositionStart: onInteraction,
					onChange: ( event ) =>
						update( {
							choices: multiSelect ? draft.choices : undefined,
							text: event.target.value,
						} ),
					onKeyDown: ( event ) => {
						if ( event.key !== 'Enter' || event.shiftKey || isImeComposing( event ) ) return;
						event.preventDefault();
						if ( ! event.repeat ) proceed();
					},
				} }
				footer={
					<div className={ styles.questionFooter }>
						{ batch && (
							<QuestionProgress
								current={ index + 1 }
								total={ questions.length }
								onBack={ index ? () => goTo( index - 1 ) : undefined }
								onNext={ ! last ? () => goTo( index + 1 ) : undefined }
							/>
						) }
						<div className={ styles.actions }>
							{ draft.skipped ? (
								<span className={ styles.skipped }>{ __( 'Skipped' ) }</span>
							) : (
								( recommended
									? ! answer || otherOpen !== -1
									: ! answer || openEnded || draft.text || multiSelect ) && (
									<SkipButton deadline={ deadline } onClick={ skip } />
								)
							) }
							{ batch && canFinish ? (
								<Button variant="neutral" disabled={ ! answer } onClick={ proceed }>
									{ __( 'Send' ) }
								</Button>
							) : (
								( openEnded || multiSelect || !! answer ) && (
									<IconButton
										variant="accent"
										className={ batch ? styles.forward : undefined }
										label={ batch ? __( 'Continue' ) : __( 'Send answer' ) }
										icon={ batch ? <ArrowRightIcon /> : <ArrowUpIcon /> }
										disabled={ ! answer }
										onClick={ proceed }
									/>
								)
							) }
						</div>
					</div>
				}
				{ ...joined }
			/>
		</div>
	);
}
