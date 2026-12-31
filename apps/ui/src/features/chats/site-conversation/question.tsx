import { Button, QuestionnaireAnswer, QuestionnaireDescription, VisuallyHidden } from '@studio/ds';
import { SITE_CHAT_MAX_FILES } from '@studio/providers';
import { __ } from '@wordpress/i18n';
import { useRef, useState } from 'react';
import { useComposerAttachments, type ComposerAttachment } from '@/data/use-composer-attachments';
import { AgentQuestion } from '../session-view/conversation/agent-question/agent-question';
import { MessageAttachments } from '../session-view/conversation/message';
import { AttachmentChips } from '@/features/composer';
import type { SiteConversation } from '@studio/providers';

type Message = SiteConversation[ 'messages' ][ number ];

export function SiteQuestion( {
	message,
	answer,
	accepted,
	onSend,
	onWrite,
	sending,
}: {
	message: Message & { question: NonNullable< Message[ 'question' ] > };
	answer?: Message;
	accepted: boolean;
	onSend?: ( text: string, files: ComposerAttachment[] ) => void;
	onWrite?: () => void;
	sending: boolean;
} ) {
	const { question } = message;
	const [ selected, select ] = useState< string[] >( [] );
	const { attachments, pendingAttachments, addFiles, removeAttachment, error } =
		useComposerAttachments( [], { siteFiles: true } );
	const picker = useRef< HTMLInputElement >( null );
	const add = useRef< HTMLButtonElement >( null );
	const limit = Math.min( question.max_files, SITE_CHAT_MAX_FILES );
	const interactive = question.state === 'open' && ! answer && ! accepted && !! onSend;
	const busy = sending || pendingAttachments.length > 0;
	return (
		<AgentQuestion
			entryId={ message.id }
			question={ question.text }
			plainText
			options={ question.choices.map( ( { label, description } ) => ( {
				label,
				description: description ?? '',
			} ) ) }
			multiSelect={ question.multiple }
			isInteractive={ interactive }
			sending={ busy }
			pickedLabel={ undefined }
			readOnly={
				interactive
					? undefined
					: {
							showChoices: question.state === 'open' && ! accepted,
							answer:
								question.state !== 'cancelled' && answer ? (
									<>
										{ answer.text && (
											<QuestionnaireAnswer style={ { whiteSpace: 'pre-wrap' } }>
												{ answer.text }
											</QuestionnaireAnswer>
										) }
										<MessageAttachments files={ answer.files } />
									</>
								) : undefined,
							description:
								question.state === 'cancelled'
									? __( 'Closed' )
									: question.state === 'answered' || accepted
									? __( 'Answered' )
									: undefined,
					  }
			}
			selectedLabels={ selected }
			onSelectionChange={ ( labels ) => {
				select( labels );
				if ( ! question.multiple ) onSend?.( labels[ 0 ], attachments );
			} }
			onChooseFreeForm={ interactive ? onWrite : undefined }
			footer={
				interactive && (
					<>
						{ sending && (
							<VisuallyHidden role="status">{ __( 'Sending answer…' ) }</VisuallyHidden>
						) }
						{ limit > 0 && (
							<>
								{ ( attachments.length > 0 || pendingAttachments.length > 0 ) && (
									<AttachmentChips
										attachments={ attachments }
										pendingAttachments={ pendingAttachments }
										annotationsAttachment={ null }
										onRemove={ ( item ) => removeAttachment( item.id ) }
										onReturnFocus={ () => add.current?.focus() }
									/>
								) }
								<Button
									ref={ add }
									layout="inline"
									disabled={ busy || attachments.length >= limit }
									onClick={ () => picker.current?.click() }
								>
									{ __( 'Add files' ) }
								</Button>
								<input
									hidden
									aria-label={ __( 'Upload attachments' ) }
									type="file"
									ref={ picker }
									multiple={ limit - attachments.length > 1 }
									onChange={ ( event ) => {
										const files = Array.from( event.currentTarget.files ?? [] ).slice(
											0,
											limit - attachments.length
										);
										event.currentTarget.value = '';
										void addFiles( files );
									} }
								/>
								{ error ? (
									<QuestionnaireDescription role="alert">{ error }</QuestionnaireDescription>
								) : attachments.length > 0 ? (
									<QuestionnaireDescription>
										{ __(
											'Anyone with the link can open files uploaded to this site’s Media Library.'
										) }
									</QuestionnaireDescription>
								) : null }
							</>
						) }
						{ ( ( question.multiple && question.choices.length > 0 ) || limit > 0 ) && (
							<Button
								variant="accent"
								layout="inline"
								disabled={ busy || ( ! selected.length && ! attachments.length ) }
								onClick={ () => onSend?.( selected.join( '\n' ), attachments ) }
							>
								{ __( 'Send' ) }
							</Button>
						) }
					</>
				)
			}
		/>
	);
}
