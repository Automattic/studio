import { pinnedModelEffort, useUserPreferences } from '@/data/queries/use-user-preferences';
import {
	getEffectiveSessionProvider,
	resolveSessionModelForProvider,
} from '@studio/agent/protocol/sessions/model';
import { getErrorMessage } from '@studio/common/lib/error-formatting';
import { canUsePaidAiModels } from '@studio/common/lib/studio-assistant-quota';
import {
	Alert,
	AlertDescription,
	AlertTitle,
	AttachmentChip,
	AttachmentRemoveButton,
	Button,
	DropOverlay,
	Field,
	FieldDescription,
	FieldError,
	FieldLabel,
	IconButton,
	InputGroup,
	InputGroupTextarea,
	VisuallyHidden,
} from '@studio/ds';
import { PaperclipIcon } from '@studio/ds/icons';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { __ } from '@wordpress/i18n';
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useAgentRunStore } from '@/data/agent-runs/context';
import { toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { useAiSettings } from '@/data/queries/use-ai-settings';
import { useStudioAssistantQuota } from '@/data/queries/use-assistant-quota';
import { useAuthUser } from '@/data/queries/use-auth-user';
import { openNewSession, SESSIONS_QUERY_KEY } from '@/data/queries/use-sessions';
import {
	toComposerSendAttachments,
	useComposerAttachments,
	useComposerDrop,
} from '@/data/use-composer-attachments';
import {
	ComposerAttachmentChip,
	getComposerDraft,
	PendingAttachments,
	saveComposerDraft,
	useComposerNotice,
} from '@/features/composer';
import { useAddSite } from './context';
import styles from './style.module.css';
import type { SetupBrief } from './context';

export function useSetupPrompt( { enabled = true, busy = false } = {} ) {
	const connector = useConnector();
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const { dispatchSession } = useAgentRunStore();
	const {
		isDialogOpen,
		linkedSetup,
		setProgress,
		formActions,
		briefDraftKey,
		createdSite,
		setCreatedSite,
	} = useAddSite();
	const inputId = useId();
	const fileInput = useRef< HTMLInputElement >( null );
	const instructionsRef = useRef< HTMLTextAreaElement >( null );
	const focusInstructions = useCallback( () => instructionsRef.current?.focus(), [] );
	const brief = useRef< SetupBrief | null >( null );
	const [ initialDraft ] = useState( () => getComposerDraft( briefDraftKey ) );
	const [ text, setText ] = useState( initialDraft.text );
	const composerAttachments = useComposerAttachments( initialDraft.attachments );
	const {
		attachments,
		addFiles,
		pendingAttachments,
		attachmentStatus,
		removeAttachment,
		pasteHandlers,
		error: attachmentError,
	} = composerAttachments;
	useEffect( () => {
		saveComposerDraft( briefDraftKey, { text, attachments } );
	}, [ briefDraftKey, text, attachments ] );
	const [ dropTarget, setDropTarget ] = useState< HTMLDivElement | null >( null );
	const dragging = useComposerDrop( busy ? null : dropTarget, composerAttachments );
	const [ retrying, setRetrying ] = useState( false );
	const { data: settings } = useAiSettings();
	const { data: preferences } = useUserPreferences();
	const { data: quota } = useStudioAssistantQuota();
	const { data: user } = useAuthUser();
	const provider = getEffectiveSessionProvider( [], settings );
	const notice = useComposerNotice( provider );
	const providerConnected = !! settings?.accounts[ provider ].connected;
	const showInstructions = providerConnected || !! linkedSetup?.prompt;
	const model = resolveSessionModelForProvider( [], provider, {
		canUsePaidModels: canUsePaidAiModels( quota, user?.email ),
		account: settings?.accounts[ provider ],
	} );
	const openSite = ( siteId: string ) => {
		if ( isDialogOpen() ) return navigate( { to: '/sites/$siteId/new', params: { siteId } } );
	};
	const startChat = async ( created = createdSite ) => {
		if ( ! created?.brief ) return;
		let chatId = created.chatId;
		setRetrying( true );
		setProgress( __( 'Starting chat…' ) );
		try {
			chatId ??= ( await openNewSession( { connector, queryClient }, created.siteId ) ).id;
			if ( isDialogOpen() ) setCreatedSite( { ...created, chatId } );
			await connector.setSessionProvider( chatId, provider, model );
			const effort = pinnedModelEffort( preferences, provider, model );
			if ( effort ) await connector.setSessionThinking( chatId, model, effort );
			const session = await connector.getSession( chatId );
			queryClient.setQueryData( [ ...SESSIONS_QUERY_KEY, chatId ], session );
			const sessionId = chatId;
			dispatchSession( sessionId, {
				type: 'queue_append',
				prompt: {
					id: crypto.randomUUID(),
					prompt:
						created.brief.prompt || __( 'Build this site using the attached files as references.' ),
					...created.brief.attachments,
				},
			} );
			const openChat = () => navigate( { to: '/sessions/$sessionId', params: { sessionId } } );
			if ( isDialogOpen() ) await openChat();
			else
				toast.success( __( 'Your site was created' ), {
					id: session.summary.ownerSitePath
						? `create-site:${ session.summary.ownerSitePath }`
						: undefined,
					action: { label: __( 'Open chat' ), onClick: openChat },
				} );
		} catch ( failure ) {
			if ( ! isDialogOpen() ) {
				toast.error( __( 'The site was created, but its chat couldn’t start.' ) );
				return;
			}
			setCreatedSite( {
				...created,
				chatId,
				error: {
					title: __( 'Your site was created, but the AI chat could not start.' ),
					message: __( 'Try starting the chat again, or open your site.' ),
					details: getErrorMessage( failure ),
				},
			} );
		} finally {
			setProgress( null );
			setRetrying( false );
		}
	};
	const actions = (
		<>
			<Button
				disabled={ retrying }
				onClick={ () => createdSite && void openSite( createdSite.siteId ) }
			>
				{ __( 'Open site' ) }
			</Button>
			<Button loading={ retrying } onClick={ () => void startChat() }>
				{ __( 'Try again' ) }
			</Button>
		</>
	);
	const recovery = createdSite?.error ? (
		<>
			<Alert variant="destructive">
				<AlertTitle>{ createdSite.error.title }</AlertTitle>
				<AlertDescription>{ createdSite.error.message }</AlertDescription>
			</Alert>
			{ formActions ? createPortal( actions, formActions ) : null }
		</>
	) : null;
	const field = enabled ? (
		<Field className={ styles.brief } hidden={ ! showInstructions } inert={ ! showInstructions }>
			<FieldLabel htmlFor={ inputId }>{ __( 'Instructions' ) }</FieldLabel>
			<VisuallyHidden role="status" aria-atomic="true">
				{ attachmentStatus }
			</VisuallyHidden>
			<InputGroup ref={ setDropTarget }>
				{ dragging && <DropOverlay>{ __( 'Drop to attach' ) }</DropOverlay> }
				{ ( attachments.length > 0 || pendingAttachments.length > 0 ) && (
					<ul className={ styles.briefAttachments } aria-label={ __( 'Attachments' ) }>
						{ attachments.map( ( attachment ) =>
							attachment.kind === 'image' ? (
								<ComposerAttachmentChip
									key={ attachment.id }
									attachment={ attachment }
									disabled={ busy }
									onRemove={ () => removeAttachment( attachment.id ) }
								/>
							) : (
								<AttachmentChip
									render={ <li /> }
									key={ attachment.id }
									aria-label={ attachment.name }
								>
									<PaperclipIcon aria-hidden="true" />
									<span className={ styles.briefAttachmentName }>{ attachment.name }</span>
									<AttachmentRemoveButton
										label={ __( 'Remove attachment' ) }
										disabled={ busy }
										onClick={ () => removeAttachment( attachment.id ) }
									/>
								</AttachmentChip>
							)
						) }
						<PendingAttachments items={ pendingAttachments } onReturnFocus={ focusInstructions } />
					</ul>
				) }
				<InputGroupTextarea
					ref={ instructionsRef }
					id={ inputId }
					className={ styles.briefTextarea }
					rows={ 3 }
					value={ text }
					disabled={ busy }
					onChange={ ( event ) => setText( event.target.value ) }
					onPaste={ pasteHandlers.onPaste }
					placeholder={ __( 'Describe what you’d like to build or change (optional)…' ) }
				/>
				<div className={ styles.briefToolbar }>
					<IconButton
						icon={ <PaperclipIcon /> }
						label={ __( 'Attach files' ) }
						disabled={ busy }
						onClick={ () => fileInput.current?.click() }
					/>
					<input
						ref={ fileInput }
						type="file"
						multiple
						aria-label={ __( 'Upload attachments' ) }
						className={ styles.fileInput }
						disabled={ busy }
						onChange={ ( event ) => {
							if ( event.target.files ) void addFiles( event.target.files );
							event.target.value = '';
						} }
					/>
				</div>
			</InputGroup>
			{ attachmentError ? <FieldError role="alert">{ attachmentError }</FieldError> : null }
			{ notice && (
				<FieldDescription>
					{ notice.message }
					{ notice.action && (
						<>
							{ ' ' }
							<Button variant="inline-link" size="inline" onClick={ notice.action.onClick }>
								{ notice.action.label }
							</Button>
						</>
					) }
				</FieldDescription>
			) }
		</Field>
	) : null;
	return {
		field,
		needsLinkedProvider:
			!! linkedSetup?.prompt && !! ( text.trim() || attachments.length ) && ! providerConnected,
		recovery,
		isAttachingFile: enabled && pendingAttachments.length > 0,
		hasAttachmentError: enabled && !! attachmentError,
		hasCreatedSite: () => !! createdSite,
		capture: () => {
			const prompt = text.trim();
			brief.current =
				enabled && ( prompt || attachments.length )
					? { prompt, attachments: toComposerSendAttachments( attachments ) }
					: null;
			return !! brief.current;
		},
		finish: async ( siteId: string ) => {
			const created = { siteId, brief: brief.current };
			if ( isDialogOpen() ) setCreatedSite( created );
			if ( created.brief ) await startChat( created );
			else await openSite( siteId );
		},
	};
}
