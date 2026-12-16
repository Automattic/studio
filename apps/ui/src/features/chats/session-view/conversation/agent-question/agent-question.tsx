import { SearchIcon } from '@studio/ds/icons';
import {
	findOwnFreeFormOptionLabel,
	SKIPPED_QUESTION,
	STOPPED_WITHOUT_ANSWER,
} from '@studio/agent/protocol/tools';
import {
	IconButton,
	Questionnaire,
	QuestionnaireAnswer,
	QuestionnaireChoice,
	QuestionnaireChoices,
	QuestionnaireDescription,
	QuestionnaireTitle,
} from '@studio/ds';
import { __, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';

import { useState, type ReactNode, type Ref } from 'react';
import { useLocalMediaDataUrl } from '@/data/queries/use-local-media';
import { getImageFilename, SAVE_IMAGE_ATTRIBUTE } from '@/features/chats/save-image';
import { QuestionOptionViewer } from './option-viewer';
import bubbleStyles from '@/features/chats/session-view/conversation/bubble.module.css';
import { joinedAttributes, type Joined } from '@/features/chats/session-view/conversation/joined';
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
	freeFormActive = false,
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
	freeFormActive?: boolean;
	onChooseFreeForm: () => void;
	ref?: Ref< HTMLFieldSetElement >;
	tabIndex?: number;
} & Joined ) {
	const answered =
		!! pickedLabel &&
		pickedLabel !== STOPPED_WITHOUT_ANSWER &&
		pickedLabel !== SKIPPED_QUESTION &&
		! isInteractive;
	const inactive = ! isInteractive && ! answered && ! showUnansweredOptions;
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
	const ownFreeFormLabel = findOwnFreeFormOptionLabel( options );
	const viewable = options.filter( ( option ) => option.image );
	const hasImages = viewable.length > 0;
	const hasTypedAnswer = answered && ! displayedSelection.length;
	const [ viewing, setViewing ] = useState< number | null >( null );
	const choose = ( label: string ) => {
		if ( label === ownFreeFormLabel ) {
			onSelectionChange?.( [] );
			onChooseFreeForm();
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
	const letter = ( index: number ) => String.fromCharCode( 65 + index );

	return (
		<div
			className={ clsx(
				bubbleStyles.filled,
				hasImages && ! inactive && ! hasTypedAnswer && styles.questionWithImages
			) }
			data-message-id={ entryId }
			data-state={ inactive ? 'inactive' : undefined }
			{ ...joinedAttributes( joined ) }
		>
			<Questionnaire
				ref={ ref }
				tabIndex={ tabIndex }
				variant="message"
				multiple={ multiSelect }
				shortcuts={ isInteractive && ! freeFormActive }
				disabled={ inactive }
				className={ styles.questionnaire }
			>
				<QuestionnaireTitle>{ question }</QuestionnaireTitle>
				{ inactive ? (
					<QuestionnaireDescription>
						{ answeredInChat
							? __( 'Answered in the chat' )
							: pickedLabel === SKIPPED_QUESTION
							? __( 'Skipped' )
							: __( 'Not answered' ) }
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
								const isOwnFreeForm = option.label === ownFreeFormLabel;
								const checked =
									isInteractive && isOwnFreeForm
										? freeFormActive && selectedLabels.length === 0
										: displayedSelection.includes( option.label );
								return (
									<QuestionnaireChoice
										key={ index }
										label={ option.label }
										description={ option.image ? option.description : undefined }
										shortcut={ letter( index ) }
										disabled={ ! isInteractive }
										checked={ checked }
										variant={ answered && ! checked ? 'muted-ghost' : undefined }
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
						</QuestionnaireChoices>
						{ isInteractive && hasImages ? (
							<QuestionOptionViewer
								options={ viewable }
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
