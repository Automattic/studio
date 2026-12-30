import { PencilIcon, SearchIcon } from '@studio/ds/icons';
import {
	findOwnFreeFormOptionLabel,
	SKIPPED_QUESTION,
	STOPPED_WITHOUT_ANSWER,
} from '@studio/agent/protocol/tools';
import {
	Button,
	IconButton,
	Questionnaire,
	QuestionnaireAnswer,
	QuestionnaireChoice,
	QuestionnaireChoices,
	QuestionnaireDescription,
	QuestionnaireTitle,
	ShortcutButton,
	Textarea,
} from '@studio/ds';
import { __, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';

import { useState, type ComponentProps, type ReactNode, type Ref } from 'react';
import { InlineMarkdown } from '@/features/chats/markdown';
import { useLocalMediaDataUrl } from '@/data/queries/use-local-media';
import { getImageFilename, SAVE_IMAGE_ATTRIBUTE } from '@/features/chats/save-image';
import { ImageViewer } from '@/features/chats/session-view/conversation/image-gallery/viewer';
import { joinedAttributes, type Joined } from '@/features/chats/session-view/conversation/joined';
import { MessageActions } from '../message/message-menu';
import messageStyles from '../message/style.module.css';
import styles from './style.module.css';

export function AgentQuestion( {
	entryId,
	question,
	options,
	multiSelect = false,
	isInteractive,
	showUnansweredOptions = false,
	answeredInChat = false,
	pickedLabel,
	selectedLabels = [],
	onSelectionChange,
	footer,
	sending,
	answerField,
	plainText = false,
	readOnly,
	onChooseFreeForm,
	ref,
	tabIndex,
	...joined
}: {
	entryId?: string;
	question: string;
	options: Array< { label: string; description: string; image?: string } >;
	multiSelect?: boolean;
	isInteractive: boolean;
	showUnansweredOptions?: boolean;
	answeredInChat?: boolean;
	pickedLabel: string | undefined;
	selectedLabels?: string[];
	onSelectionChange?: ( labels: string[] ) => void;
	footer?: ReactNode;
	sending?: boolean;
	answerField?: ComponentProps< typeof Textarea >;
	plainText?: boolean;
	readOnly?: { answer?: ReactNode; description?: string; showChoices?: boolean };
	onChooseFreeForm?: () => void;
	ref?: Ref< HTMLFieldSetElement >;
	tabIndex?: number;
} & Joined ) {
	const [ viewing, setViewing ] = useState< number | null >( null );
	const answered =
		!! pickedLabel &&
		pickedLabel !== STOPPED_WITHOUT_ANSWER &&
		pickedLabel !== SKIPPED_QUESTION &&
		! isInteractive;
	const inactive = ! isInteractive && ! answered && ! showUnansweredOptions;

	if ( inactive && answeredInChat ) {
		return (
			<div
				className={ messageStyles.assistantTurn }
				data-message-id={ entryId }
				{ ...joinedAttributes( joined ) }
			>
				<div className={ messageStyles.assistantText } { ...joinedAttributes( joined ) }>
					<InlineMarkdown>{ question }</InlineMarkdown>
				</div>
				<MessageActions text={ question } onReply={ onChooseFreeForm } />
			</div>
		);
	}

	const exactAnswer = options.find( ( option ) => option.label === pickedLabel );
	const selectedOptions = exactAnswer
		? [ exactAnswer ]
		: multiSelect
		? options.filter( ( option ) => pickedLabel?.split( ', ' ).includes( option.label ) )
		: [];
	const answerOptions =
		selectedOptions.map( ( option ) => option.label ).join( ', ' ) === pickedLabel
			? selectedOptions
			: [];
	const displayedSelection = isInteractive
		? selectedLabels
		: answerOptions.map( ( option ) => option.label );
	const customSelected = !! answerField?.value?.toString().trim();
	const hasSelection = displayedSelection.length > 0 || customSelected;
	const ownFreeFormLabel = plainText ? undefined : findOwnFreeFormOptionLabel( options );
	const inline = !! answerField;
	const viewable = options.filter( ( option ) => option.image );
	const hasImages = viewable.length > 0;
	const hasTypedAnswer = answered && ! displayedSelection.length;
	const choose = ( label: string ) => {
		if ( label === ownFreeFormLabel ) {
			onSelectionChange?.( [] );
			onChooseFreeForm?.();
		} else {
			onSelectionChange?.(
				multiSelect
					? options
							.map( ( option ) => option.label )
							.filter( ( other ) => ( other === label ) !== selectedLabels.includes( other ) )
					: [ label ]
			);
		}
	};
	const shortcut = ( index: number ) => {
		const letter = String.fromCharCode( 65 + index );
		if ( index >= 9 || hasImages ) return [ letter ];
		const number = String( index + 1 );
		return inline ? [ letter, number ] : [ number, letter ];
	};
	const answerKeys = options.length ? shortcut( options.length ) : undefined;
	const placeholder = options.length ? __( 'Something else' ) : __( 'Your answer' );
	const field = answerField && (
		<Textarea
			{ ...answerField }
			className={ styles.answerField }
			variant={ answerKeys ? 'group' : 'default' }
			aria-label={ placeholder }
			aria-keyshortcuts={ answerKeys?.join( ' ' ) }
			placeholder={ placeholder }
			rows={ answerKeys ? 1 : 2 }
		/>
	);

	return (
		<div
			className={ clsx(
				styles.questionBubble,
				hasImages && ! inactive && ! hasTypedAnswer && styles.questionWithImages
			) }
			data-message-id={ entryId }
			data-state={ inactive ? 'inactive' : undefined }
			{ ...joinedAttributes( joined ) }
		>
			<Questionnaire
				ref={ ref }
				tabIndex={ tabIndex }
				multiple={ multiSelect }
				shortcuts={ isInteractive }
				disabled={ inactive || sending }
				className={ styles.questionnaire }
			>
				<QuestionnaireTitle>
					{ plainText ? question : <InlineMarkdown>{ question }</InlineMarkdown> }
				</QuestionnaireTitle>
				{ readOnly ? (
					readOnly.answer ??
					( readOnly.showChoices && options.length ? (
						<ul>
							{ options.map( ( { label, description } ) => (
								<li key={ label }>
									{ label }
									{ description && (
										<QuestionnaireDescription>{ description }</QuestionnaireDescription>
									) }
								</li>
							) ) }
						</ul>
					) : readOnly.description ? (
						<QuestionnaireDescription>{ readOnly.description }</QuestionnaireDescription>
					) : null )
				) : inactive ? (
					<QuestionnaireDescription>
						{ pickedLabel === SKIPPED_QUESTION ? __( 'Skipped' ) : __( 'Not answered' ) }
					</QuestionnaireDescription>
				) : hasTypedAnswer ? (
					<QuestionnaireAnswer>{ pickedLabel }</QuestionnaireAnswer>
				) : (
					<>
						{ isInteractive && multiSelect ? (
							<QuestionnaireDescription>
								{ __( 'Select all that apply.' ) }
							</QuestionnaireDescription>
						) : null }
						<QuestionnaireChoices layout={ hasImages ? 'grid' : 'list' }>
							{ options.map( ( option, index ) => {
								const checked = displayedSelection.includes( option.label );
								return (
									<QuestionnaireChoice
										variant={ hasSelection && ! checked ? 'muted-ghost' : 'ghost' }
										shortcutPosition="start"
										key={ index }
										label={ option.label }
										description={ plainText ? option.description : undefined }
										shortcut={ isInteractive ? shortcut( index ) : undefined }
										disabled={ ! isInteractive }
										checked={ checked }
										wide={ hasImages && ! option.image }
										media={ option.image ? <QuestionOptionImage path={ option.image } /> : null }
										action={
											isInteractive && option.image ? (
												<IconButton
													className={ styles.questionOptionZoom }
													size="compact"
													icon={ <SearchIcon /> }
													label={ sprintf(
														// translators: %s: name of a design option.
														__( 'View %s larger' ),
														option.label
													) }
													onClick={ () => setViewing( viewable.indexOf( option ) ) }
												/>
											) : null
										}
										onSelect={ () => choose( option.label ) }
									/>
								);
							} ) }
							{ field && answerKeys ? (
								<div className={ styles.customChoice }>
									<ShortcutButton
										variant="ghost"
										input={ field }
										shortcutPosition="start"
										shortcut={ answerKeys[ 0 ] }
										selected={ customSelected }
									/>
								</div>
							) : (
								field
							) }
						</QuestionnaireChoices>
						{ isInteractive && ! inline && ! ownFreeFormLabel && onChooseFreeForm && (
							<Button layout="inline" className={ styles.writeAnswer } onClick={ onChooseFreeForm }>
								{ __( 'Write an answer' ) }
								<PencilIcon data-icon="inline-end" />
							</Button>
						) }
						{ isInteractive && hasImages ? (
							<ImageViewer
								images={ viewable }
								open={ viewing !== null }
								onClose={ () => setViewing( null ) }
								index={ viewing }
								onIndexChange={ setViewing }
								onChoose={ multiSelect ? undefined : choose }
							/>
						) : null }
					</>
				) }
				{ footer }
			</Questionnaire>
		</div>
	);
}

function QuestionOptionImage( { path }: { path: string } ) {
	const localFileQuery = useLocalMediaDataUrl( path );

	if ( localFileQuery.isError ) {
		return (
			<span className={ styles.questionOptionImageUnavailable } aria-hidden="true">
				{ __( 'Preview unavailable' ) }
			</span>
		);
	}
	if ( ! localFileQuery.data ) {
		return <span className={ styles.questionOptionImageLoading } aria-hidden="true" />;
	}
	return (
		<span className={ styles.questionOptionImage }>
			<img
				src={ localFileQuery.data }
				alt=""
				{ ...{ [ SAVE_IMAGE_ATTRIBUTE ]: getImageFilename( localFileQuery.data, path ) } }
			/>
		</span>
	);
}
