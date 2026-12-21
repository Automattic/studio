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
} from '@studio/ds';
import { __, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';

import { useState, type ReactNode, type Ref } from 'react';
import { InlineMarkdown } from '@/features/chats/markdown';
import { useLocalMediaDataUrl } from '@/data/queries/use-local-media';
import { getImageFilename, SAVE_IMAGE_ATTRIBUTE } from '@/features/chats/save-image';
import { ImageViewer } from '@/features/chats/session-view/conversation/image-gallery/viewer';
import bubbleStyles from '@/features/chats/session-view/conversation/bubble.module.css';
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
	showWriteAnswer = true,
	inTray = false,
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
	showWriteAnswer?: boolean;
	inTray?: boolean;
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
	const ownFreeFormLabel = findOwnFreeFormOptionLabel( options );
	const viewable = options.filter( ( option ) => option.image );
	const hasImages = viewable.length > 0;
	const trayList = inTray && ! hasImages;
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
		return index < 9 && ! hasImages ? [ String( index + 1 ), letter ] : letter;
	};

	return (
		<div
			className={ clsx(
				bubbleStyles.filled,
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
				variant="message"
				multiple={ multiSelect }
				shortcuts={ isInteractive }
				disabled={ inactive || sending }
				className={ styles.questionnaire }
			>
				<QuestionnaireTitle>
					<InlineMarkdown>{ question }</InlineMarkdown>
				</QuestionnaireTitle>
				{ inactive ? (
					<QuestionnaireDescription>
						{ pickedLabel === SKIPPED_QUESTION ? __( 'Skipped' ) : __( 'Not answered' ) }
					</QuestionnaireDescription>
				) : hasTypedAnswer ? (
					<QuestionnaireAnswer>{ pickedLabel }</QuestionnaireAnswer>
				) : (
					<>
						{ isInteractive && multiSelect ? (
							<QuestionnaireDescription className={ styles.choiceDescription }>
								{ __( 'Select all that apply.' ) }
							</QuestionnaireDescription>
						) : null }
						<QuestionnaireChoices
							layout={ hasImages ? 'grid' : 'list' }
							className={ trayList ? styles.trayChoices : undefined }
						>
							{ options.map( ( option, index ) => {
								return (
									<QuestionnaireChoice
										variant={ inTray ? 'ghost' : 'muted' }
										shortcutPosition={ trayList ? 'start' : 'end' }
										key={ index }
										label={ option.label }
										description={ option.image ? option.description : undefined }
										shortcut={ isInteractive ? shortcut( index ) : undefined }
										disabled={ ! isInteractive }
										checked={ displayedSelection.includes( option.label ) }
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
						{ isInteractive && ! ownFreeFormLabel && showWriteAnswer && onChooseFreeForm && (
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
