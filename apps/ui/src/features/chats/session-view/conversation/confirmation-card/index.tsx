/// <reference lib="es2021.intl" />
import { SKIPPED_QUESTION, STOPPED_WITHOUT_ANSWER } from '@studio/agent/protocol/tools';
import {
	Button,
	Checkbox,
	Field,
	FieldContent,
	FieldDescription,
	FieldLabel,
	Kbd,
	Questionnaire,
	QuestionnaireDescription,
	QuestionnaireTitle,
	VisuallyHidden,
} from '@studio/ds';
import { __, sprintf } from '@wordpress/i18n';
import { displayShortcut, isAppleOS } from '@wordpress/keycodes';
import { memo, useId, useState, type KeyboardEvent } from 'react';
import { useUserLocale } from '@/data/queries/use-user-locale';
import { getSiteConfirmationOption } from '@/data/site-confirmations';
import { isImeComposing, isShortcut } from '@/lib/keyboard';
import questionStyles from '../agent-question/style.module.css';
import { joinedAttributes, type Joined } from '../joined';
import styles from './style.module.css';
import type { AgentQuestionRenderItem } from '../transcript-items';

function approvalRequest( action: string, locale: string ) {
	const text = action.trim();
	if ( /[?？؟]$/.test( text ) || /^WordPress Studio wants to /i.test( text ) ) {
		return text;
	}

	// The agent supplies a short action phrase. Preserve acronyms and site names.
	const phrase =
		locale === 'en' ? text.replace( /^[A-Z](?=[a-z]+\b)/, ( first ) => first.toLowerCase() ) : text;
	/* translators: %s is an action such as "replace the banner photo". */
	return sprintf( __( 'WordPress Studio wants to %s' ), phrase );
}

// Require a match for the entire action. A partial match could hide a different
// target or a qualifier such as “except the homepage”.
function additionalDetails( heading: string, details: string[], locale: string ) {
	const phrase = ( text: string ) => {
		const clause = text
			.trim()
			.replace( /[.。]$/u, '' )
			.replace( /^\p{Lu}(?=\p{Ll}+ )/u, ( first ) => first.toLocaleLowerCase( locale ) );
		// English headings often omit “the” after the verb in each action.
		return locale === 'en'
			? clause.replace( /(^| and |, )([a-z]+) the (?=[a-z])/g, '$1$2 ' )
			: clause;
	};
	const title = phrase( heading );
	const lines = details.filter( ( line ) => line.trim() && phrase( line ) !== title );
	if ( lines.length < 2 ) return lines;

	const repeated = lines.filter( ( line ) => title.includes( phrase( line ) ) );
	if (
		repeated.length < 2 ||
		new Intl.ListFormat( locale ).format( repeated.map( phrase ) ) !== title
	) {
		return lines;
	}
	return lines.filter( ( line ) => ! repeated.includes( line ) );
}

export const ConfirmationCard = memo( function ConfirmationCard( {
	question,
	isWaiting,
	sending,
	pickedLabel,
	onAnswer,
	onApproveForChat,
	...joined
}: {
	question: AgentQuestionRenderItem;
	isWaiting: boolean;
	sending?: boolean;
	pickedLabel: string | undefined;
	onAnswer: ( question: string, label: string ) => void;
	onApproveForChat?: ( question: string, label: string ) => void;
} & Joined ) {
	const [ approve, decline ] = question.options;
	const autoApproval =
		isWaiting && onApproveForChat ? getSiteConfirmationOption( true ) : undefined;
	const checkboxId = useId();
	const [ switchMode, setSwitchMode ] = useState( false );
	const approveAction = switchMode && onApproveForChat ? onApproveForChat : onAnswer;
	const approveLabel =
		switchMode && onApproveForChat ? __( 'Approve for this chat' ) : __( 'Approve' );
	const locale = useUserLocale() ?? 'en';
	const details = additionalDetails(
		question.question,
		question.confirmation?.details ?? [],
		locale
	);
	const answered =
		pickedLabel && pickedLabel !== STOPPED_WITHOUT_ANSWER && pickedLabel !== SKIPPED_QUESTION;
	const [ submitted, setSubmitted ] = useState< string >();

	function submit( option: typeof approve ) {
		if ( ! isWaiting || sending ) return;
		setSubmitted( option.label );
		const answer = option === approve ? approveAction : onAnswer;
		answer( question.question, option.label );
	}

	function handleKeyDown( event: KeyboardEvent< HTMLFieldSetElement > ) {
		if (
			event.defaultPrevented ||
			isImeComposing( event ) ||
			! event.currentTarget.contains( event.target as Node )
		)
			return;
		const escape =
			event.key === 'Escape' &&
			! event.metaKey &&
			! event.ctrlKey &&
			! event.shiftKey &&
			! event.altKey;
		if ( ! escape && ! isShortcut( event.nativeEvent, 'Enter' ) ) return;
		event.preventDefault();
		event.stopPropagation();
		if ( ! event.repeat ) submit( escape ? decline : approve );
	}

	const decision = ! answered
		? __( 'Not approved' )
		: pickedLabel === approve.label
		? __( 'Approved' )
		: pickedLabel === decline.label
		? __( 'Declined' )
		: pickedLabel;
	return (
		<div
			className={ questionStyles.questionBatch }
			data-pending-decision={ isWaiting || undefined }
			{ ...joinedAttributes( joined ) }
		>
			<div className={ styles.bubble } { ...joinedAttributes( joined ) }>
				<Questionnaire
					variant="message"
					tabIndex={ isWaiting ? -1 : undefined }
					onKeyDown={ isWaiting ? handleKeyDown : undefined }
				>
					<QuestionnaireTitle className={ styles.title }>
						{ isWaiting ? approvalRequest( question.question, locale ) : question.question }
					</QuestionnaireTitle>
					{ details.length === 1 && (
						<QuestionnaireDescription className={ styles.description }>
							{ details[ 0 ] }
						</QuestionnaireDescription>
					) }
					{ details.length > 1 && (
						<ul className={ styles.details }>
							{ details.map( ( line, index ) => (
								<li key={ index }>{ line }</li>
							) ) }
						</ul>
					) }
					{ autoApproval && (
						<Field orientation="horizontal" className={ styles.permission }>
							<Checkbox
								id={ checkboxId }
								className={ styles.permissionCheckbox }
								aria-describedby={ checkboxId + '-description' }
								checked={ switchMode }
								onCheckedChange={ setSwitchMode }
								disabled={ sending }
							/>
							<FieldContent>
								<FieldLabel htmlFor={ checkboxId }>
									{ sprintf(
										/* translators: %s is the permission mode “Approve for me”. */
										__( 'Switch this chat to “%s”' ),
										autoApproval.label
									) }
								</FieldLabel>
								<FieldDescription id={ checkboxId + '-description' } width="full">
									{ autoApproval.description }
								</FieldDescription>
							</FieldContent>
						</Field>
					) }
					<div className={ styles.footer }>
						{ isWaiting ? (
							<>
								{ [ decline, approve ].map( ( option ) => (
									<Button
										key={ option.label }
										layout="row"
										variant="muted"
										className={ styles.action }
										disabled={ sending }
										loading={ sending && submitted === option.label }
										loadingMode="replace"
										aria-keyshortcuts={
											option === decline ? 'Escape' : isAppleOS() ? 'Meta+Enter' : 'Control+Enter'
										}
										onClick={ () => submit( option ) }
									>
										<span className={ styles.actionContent }>
											<span>{ option === approve ? approveLabel : decline.label }</span>
											<Kbd variant="inset" aria-hidden="true">
												{ option === approve ? displayShortcut.primary( '↵' ) : __( 'Esc' ) }
											</Kbd>
										</span>
									</Button>
								) ) }
								{ sending && (
									<VisuallyHidden role="status">{ __( 'Sending decision…' ) }</VisuallyHidden>
								) }
							</>
						) : (
							<span role="status" className={ styles.result }>
								{ decision }
							</span>
						) }
					</div>
				</Questionnaire>
			</div>
		</div>
	);
} );
