import { validateStudioChatImages } from '@studio/agent/protocol/chat-images';
import { findReplyImage, type ReplyImage } from '@/data/image-reply';
import { linkTypedMentions } from '@studio/agent/protocol/bot-mention';
import { getMessagePreview, type ReplyReference } from '@studio/agent/protocol/reply-reference';
import { type ThinkingSetting } from '@studio/agent/protocol/thinking';
import {
	AttachmentChip,
	AttachmentChipTrigger,
	AttachmentRemoveButton,
	DropOverlay,
	Button,
	handleCommandKey,
	InputGroup,
	Kbd,
	Popover,
	IconButton,
	StudioIcon,
	VisuallyHidden,
} from '@studio/ds';
import { useSubmitFeedback } from '@studio/ds/hooks';
import { AgentAvatar } from '@/lib/agent-avatar';
import { FileImageIcon, ModelsIcon, PaperclipIcon, PlusIcon } from '@studio/ds/icons';
import { type ProviderId, type SiteAgent, type SitePerson } from '@studio/providers';
import { __, sprintf } from '@wordpress/i18n';
import { isAppleOS } from '@wordpress/keycodes';
import {
	forwardRef,
	useCallback,
	useEffect,
	useId,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
	type FocusEvent,
	type KeyboardEvent as ReactKeyboardEvent,
	type MouseEvent as ReactMouseEvent,
	type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { modelSupportsImages, useAiSettings } from '@/data/queries/use-ai-settings';
import type { ChatConfirmationCommand } from '@/data/queries/use-chat-confirmation-command';
import { useIsOutOfAiCredits } from '@/data/queries/use-is-out-of-ai-credits';
import { useUserSkillCommands } from '@/data/queries/use-site-agent-files';
import { useUserPreferences } from '@/data/queries/use-user-preferences';
import { useOpenSettings } from '@/data/use-open-settings';
import { useVoiceInput } from '@/data/use-voice-input';
import { usePanelCommand } from '@/data/use-panel-command';
import {
	getStagedAnnotations,
	removeAnnotations,
	type PreviewAnnotation,
} from '@/features/annotations';
import { AttachmentChips } from '@/features/composer/attachment-chips';
import { applyCommandToDraft, getComposerCommands } from '@/features/composer/composer-commands';
import { composerSubmission } from '@/features/composer/composer-submission';
import { ComposerTray } from '@/features/composer/composer-tray';
import {
	getComposerDraft,
	saveComposerDraft,
	type ThreadTarget,
} from '@/features/composer/draft-store';
import { FamilySwitchConfirmDialog } from '@/features/composer/family-switch-confirm-dialog';
import { ModelPicker } from '@/features/composer/model-picker';
import { PickerOptions } from './picker-menu';
import type { SiteAgentSelection } from '@studio/agent/protocol/sessions/types';
import { NoticeTab, type ComposerNotice } from '@/features/composer/notice-tab';
import { pendingComposerDraftSlot } from '@/features/composer/pending-draft';
import { RunButton, SendButton } from '@/features/composer/submit-button';
import type { ResumeQueueAction } from '@/features/composer/submit-button';
import { SkillEditor, type ComposerEditorHandle } from './skill-editor';
import { ThreadReply } from './thread-reply';
import { useCommandSheet } from '@/features/composer/use-command-sheet';
import { useComposerDraftEdit } from '@/features/composer/use-composer-draft-edit';
import { useComposerHandle, type ComposerHandle } from '@/features/composer/use-composer-handle';
import { useDraftAttachments } from '@/features/composer/use-draft-attachments';
import { useInlineComposer } from '@/features/composer/use-inline-composer';
import { useLowCreditNotice } from './use-low-credit-notice';
import { useModelAccess } from '@/features/composer/use-model-access';
import { useModelSwitch } from '@/features/composer/use-model-switch';
import { VoiceInputButton } from '@/features/composer/voice-input-button';
import { VoiceWaveform } from '@/features/composer/voice-waveform';
import { isImeComposing, matchesShortcutModifiers } from '@/lib/keyboard';
import styles from './style.module.css';
import {
	useConnector,
	type AiModelId,
	type SessionEntry,
	type StudioVisualAnnotationSummary,
} from '@/data/core';
import type { ComposerAttachment, ComposerSendAttachments } from '@/data/use-composer-attachments';

/**
 * Invisible structural placeholder that mirrors Composer's outer DOM, so the
 * loading state reserves the same vertical space without a visible composer.
 */
export function ComposerSkeleton() {
	return (
		<div
			data-control-shape="round"
			className={ styles.root }
			style={ { visibility: 'hidden' } }
			inert
		>
			<div className={ styles.shell }>
				<textarea className={ styles.input } rows={ 1 } />
				<div className={ styles.leftActions }>
					<Button />
				</div>
			</div>
		</div>
	);
}

interface ComposerProps {
	contextImage?: ReplyImage;
	busy: boolean;
	startingChat?: boolean;

	steeringAvailable?: boolean;
	followUpBehavior?: 'queue' | 'steer';
	isInterrupting?: boolean;
	model: AiModelId;
	onSend: (
		prompt: string,
		options?: ComposerSendAttachments & {
			delivery?: 'steer';
			displayMessage?: string;
			reply?: import('@studio/agent/protocol/reply-reference').ReplyReference;
			thread?: ThreadTarget;
			siteAttachments?: ComposerAttachment[];
			visualAnnotations?: StudioVisualAnnotationSummary[];
		}
	) => Promise< void >;
	onOpenReply?: ( reply: ReplyReference ) => void;
	onInterrupt: () => Promise< void >;
	sessionId?: string;
	draftKey?: string;
	provider?: ProviderId;
	entries?: SessionEntry[];
	// The local site the session belongs to; a confirmed family switch opens
	// the fresh session under it.
	ownerSiteId?: string;
	onSwitchSession?: ( sessionId: string ) => void;
	onNewChat?: () => void;
	autoFocus?: boolean;
	// 'field': embedded in a form that submits the draft itself via
	// `getSubmission()` — no Send/Stop control, Enter inserts a newline.
	variant?: 'chat' | 'field';
	placeholder?: string;
	ariaLabel?: string;
	// The placeholder describes work in progress (e.g. the site starting).
	placeholderBusy?: boolean;
	// The next message the agent expects, offered in place of the placeholder: Tab takes it as the
	// draft, Escape turns it down.
	suggestion?: string;
	onDismissSuggestion?: () => void;
	onStartSite?: () => void;
	onStopSite?: () => void;
	onAnnotate?: () => void;
	annotationDisabled?: boolean;
	siteActionDisabled?: boolean;
	// The side of the site the chat works on: a live site has no folder, and no server to start.
	environment?: 'local' | 'live';
	// Live site chats upload files on send and use the site's people and bots for mentions.
	siteFiles?: boolean;
	// The bots a message can mention, with the site's name for those that live on it.
	bots?: ( SiteAgent & { siteName?: string } )[];
	// The people a message can mention.
	people?: SitePerson[];
	siteAgents?: SiteAgent[];
	// Whether an agent without an avatar shows its initial.
	showInitials?: boolean;
	siteAgent?: SiteAgentSelection;
	// Whether Studio's own agent is one of the choices.
	offerStudioAgent?: boolean;
	onAgentChange?: ( selection: SiteAgentSelection | null ) => void;
	// Switches the site agent's model in a chat that already started, where the agent is fixed.
	onSiteModelChange?: ( model: string ) => void;
	// Where files can be dropped; the composer itself when absent.
	dropTarget?: HTMLElement | null;
	// The site whose preview annotations go out with the next message.
	annotationSiteId?: string;
	onModelChange?: ( model: AiModelId, provider: ProviderId ) => void;
	thinking?: ThinkingSetting;
	onThinkingChange?: ( thinking: ThinkingSetting ) => void;
	// Why the chat can't send right now; a send attempt shakes it.
	notice?: ComposerNotice;
	fallbackNotice?: ComposerNotice & { role?: 'alert' | 'status' };
	recipients?: ( text: string, thread?: ThreadTarget ) => string[];
	noBotAsked?: boolean;
	queue?: ReactNode;
	resumeQueueAction?: ResumeQueueAction;
	confirmationCommand?: ChatConfirmationCommand;
	savingConfirmations?: boolean;
}

function shouldShellFocusTextarea( target: EventTarget ) {
	if ( ! ( target instanceof Element ) ) {
		return true;
	}
	return ! target.closest(
		'button, input, textarea, [contenteditable], select, a, [role="button"], [role="menuitem"]'
	);
}

const ComposerContent = forwardRef< ComposerHandle, ComposerProps >( function ComposerContent(
	{
		busy: chatBusy,
		contextImage,
		startingChat = false,
		steeringAvailable = false,
		followUpBehavior = 'queue',
		isInterrupting = false,
		model,
		onSend,
		onOpenReply,
		onInterrupt,
		sessionId,
		draftKey = sessionId,
		provider,
		entries,
		ownerSiteId,
		onSwitchSession,
		onNewChat,
		autoFocus = false,
		variant = 'chat',
		placeholder: placeholderOverride,
		ariaLabel,
		placeholderBusy = false,
		suggestion,
		onDismissSuggestion,
		onStartSite,
		onStopSite,
		onAnnotate,
		annotationDisabled = false,
		siteActionDisabled = false,
		environment = 'local',
		siteFiles = false,
		bots,
		people,
		siteAgents,
		showInitials = false,
		offerStudioAgent = true,
		siteAgent,
		onAgentChange,
		onSiteModelChange,
		dropTarget,
		annotationSiteId,
		onModelChange,
		thinking,
		onThinkingChange,
		notice: blockingNotice,
		fallbackNotice,
		recipients,
		noBotAsked,
		queue,
		resumeQueueAction,
		confirmationCommand,
		savingConfirmations = false,
	},
	ref
) {
	const { capabilities } = useConnector();
	const isField = variant === 'field';
	const panelCommand = usePanelCommand( isField ? undefined : ownerSiteId );
	const siteCommand =
		isField || environment === 'live'
			? undefined
			: onStopSite
			? 'stop'
			: onStartSite
			? 'start'
			: undefined;
	const [ initialDraft ] = useState( () => getComposerDraft( draftKey ) );
	const draftEdit = useComposerDraftEdit( draftKey );
	const [ value, setValue ] = useState( initialDraft.text );
	const [ reply, setReply ] = useState( initialDraft.reply );
	const [ draftThread, setThread ] = useState( initialDraft.thread );
	// A queued message being edited isn't the draft that answers in a thread.
	const thread = draftEdit.editing ? undefined : draftThread;
	// A thread reply doesn't wait for the chat's own run.
	const busy = chatBusy && ! thread;
	const [ submitting, setSending ] = useState( false );
	const sending = startingChat || submitting;
	const [ validationError, setValidationError ] = useState< {
		notice: ComposerNotice;
		value: string;
		model: AiModelId;
		attachments: ComposerAttachment[];
		notes: PreviewAnnotation[];
	} | null >( null );
	const [ modelOpen, setModelOpen ] = useState( false );
	const [ agentOpen, setAgentOpen ] = useState( false );
	const { feedback: noticeFeedback, shake: shakeNotice } = useSubmitFeedback();
	const { feedback: submitFeedback, shake: showSubmitError } = useSubmitFeedback();
	const [ shellNode, setShellNode ] = useState< HTMLDivElement | null >( null );
	const shellRef = useRef< HTMLDivElement | null >( null );
	const attachShell = useCallback( ( node: HTMLDivElement | null ) => {
		shellRef.current = node;
		setShellNode( node );
	}, [] );
	const [ rootNode, setRootNode ] = useState< HTMLDivElement | null >( null );
	const textareaRef = useRef< ComposerEditorHandle | null >( null );
	const fileInputRef = useRef< HTMLInputElement | null >( null );
	const insertedCursorRef = useRef< number | null >( null );
	const pendingCommandRef = useRef< ( () => void ) | undefined >( undefined );
	const slashListId = useId();
	const draftEffectInitializedRef = useRef( false );
	const openSettings = useOpenSettings();
	const { data: preferences } = useUserPreferences();

	const { sessionProvider, providers, isModelLocked } = useModelAccess( {
		sessionId,
		entries,
		provider,
	} );
	const selectedAgent = siteAgents?.find( ( agent ) => agent.id === siteAgent?.agentId );
	const siteModels = selectedAgent?.models;
	const hasOtherAgent =
		offerStudioAgent || siteAgents?.some( ( agent ) => agent.id !== siteAgent?.agentId );
	const showAgentPicker = ! isField && ! draftEdit.editing && !! siteAgents?.length;
	const showModelPicker =
		! draftEdit.editing &&
		// With multiplayer on, each bot's settings say what it runs on.
		! preferences?.multiplayer &&
		( siteAgent ? !! siteModels?.length : providers.length > 0 );
	const isWpcom = ! siteAgent && sessionProvider === 'wpcom';
	const isOutOfCredits = useIsOutOfAiCredits() && isWpcom;
	const lowCreditNotice = useLowCreditNotice(
		isWpcom && ! isField && ! draftEdit.editing && providers.includes( 'wpcom' )
	);
	const blockingComposerNotice: ComposerNotice | undefined = draftEdit.editing
		? undefined
		: blockingNotice ??
		  ( isOutOfCredits
				? {
						tourReason: 'credits',
						tourTitle: __( 'Out of credits' ),
						tourDescription: __( 'Add AI credits to keep the conversation going.' ),
						message: __( 'You’re out of WordPress.com AI credits.' ),
						creditIndicator: 0,
						action: {
							label: __( 'Add credits' ),
							onClick: () => openSettings( 'usage', undefined, 'add-credits' ),
						},
				  }
				: undefined );

	// A chat on a live site doesn't work in a local site's folder.
	const userSkills = useUserSkillCommands(
		isField || environment === 'live' ? undefined : ownerSiteId
	);
	const sheet = useCommandSheet( {
		siteId: isField ? undefined : ownerSiteId,
		sessionId,
		value,
		bots,
		people,
		onlyMembers: siteFiles,
		userSkills,
		commands: siteFiles
			? []
			: getComposerCommands( {
					panelCommand,
					siteCommand,
					canAnnotate: ! isField && !! onAnnotate,
					canStartNewChat: ! isField && ! draftEdit.editing && !! onNewChat,
					confirmationCommand: isField || draftEdit.editing ? undefined : confirmationCommand,
					canChooseModel: showModelPicker && ! busy,
					canConnectProvider: ! capabilities.guest,
			  } ),
		isDisabled: ( name ) =>
			( name === siteCommand && siteActionDisabled ) ||
			( name === 'annotate' && !! onAnnotate && ( annotationDisabled || siteActionDisabled ) ),
	} );

	const addSearch = sheet.addSearch;
	const beforeAdd = addSearch ? value.slice( 0, addSearch.start ) : '';
	const addPrefix = beforeAdd && ! /\s$/.test( beforeAdd ) ? beforeAdd + ' ' : beforeAdd;
	const addTail = addSearch ? value.slice( addSearch.end ) : '';
	const addSuffix = addTail && ! /^\s/.test( addTail ) ? ' ' + addTail : addTail;
	const editorValue = addSearch?.fragment ? addPrefix + addSearch.fragment + addSuffix : value;

	const closeCommandSheet = () => {
		if ( addSearch?.fragment ) {
			insertedCursorRef.current = addSearch.start;
		}
		sheet.close();
	};

	const cancelThread = ( event: ReactKeyboardEvent ) => {
		if ( ! thread || event.key !== 'Escape' || event.defaultPrevented || isImeComposing( event ) )
			return;
		event.preventDefault();
		event.stopPropagation();
		if ( sheet.open ) closeCommandSheet();
		else setThread( undefined );
	};

	// Replaces the `/fragment` before the cursor: a skill lands as `/name`, an
	// action runs and leaves the draft without its fragment.
	const runCommand = ( name: string ) => {
		closeCommandSheet();
		const start = addSearch?.start ?? textareaRef.current?.selectionStart ?? value.length;
		const end = addSearch?.end ?? textareaRef.current?.selectionEnd ?? start;
		const mention = sheet.mentions.find( ( chat ) => chat.value === name )?.token;
		const isSkill = sheet.skills.some( ( skill ) => skill.name === name );
		const draft = applyCommandToDraft( value, start, end, mention ?? name, isSkill );
		if ( ! isSkill && ! mention ) {
			if ( name === 'add-files' ) {
				fileInputRef.current?.click();
			} else if ( name === 'start' ) {
				onStartSite?.();
			} else if ( name === 'stop' ) {
				onStopSite?.();
			} else if ( name === 'annotate' ) {
				onAnnotate?.();
			} else if ( name === 'model' ) {
				pendingCommandRef.current = () => setModelOpen( true );
			} else if ( name === 'connect-provider' ) {
				openSettings( 'providers', undefined, 'ai-providers' );
			} else if ( name === 'panel' ) {
				panelCommand?.run();
			} else if ( name === 'auto' ) {
				confirmationCommand?.run();
			} else if ( name === 'new' ) {
				pendingCommandRef.current = onNewChat;
			}
		}
		if ( draft ) {
			insertedCursorRef.current = draft.cursor;
			setValue( draft.text );
			textareaRef.current?.focus();
		}
	};

	const insertDictation = ( text: string ) => {
		const editor = textareaRef.current;
		const start = Math.min( editor?.selectionStart ?? value.length, value.length );
		const end = Math.min( editor?.selectionEnd ?? start, value.length );
		const before = value.slice( 0, start );
		const after = value.slice( end );
		const inserted =
			( before && ! /\s$/.test( before ) ? ' ' : '' ) +
			text +
			( after && ! /^\s/.test( after ) ? ' ' : '' );
		insertedCursorRef.current = before.length + inserted.length;
		setValue( before + inserted + after );
		editor?.focus();
	};
	const voice = useVoiceInput( insertDictation );

	useLayoutEffect( () => {
		const cursor = insertedCursorRef.current;
		if ( cursor !== null ) {
			textareaRef.current?.setSelectionRange( cursor, cursor );
			insertedCursorRef.current = null;
		}
	}, [ editorValue ] );

	useLayoutEffect( () => {
		if ( addSearch?.fragment === '' ) {
			textareaRef.current?.setSelectionRange( addSearch.start, addSearch.end );
			textareaRef.current?.focus();
		}
	}, [ addSearch ] );

	const closeSheetOnFocusOut = ( event: FocusEvent< HTMLDivElement > ) => {
		const next = event.relatedTarget;
		if ( ( sheet.open || addSearch ) && next && ! event.currentTarget.contains( next ) ) {
			closeCommandSheet();
		}
	};

	const fileDropTarget = dropTarget ?? shellNode;
	const {
		draftAttachments,
		resetEditAttachments,
		attachmentError,
		attachmentErrorKind,
		dismissAttachmentError,
		attachments,
		restoreAttachments,
		pasteHandlers,
		stagedNotes,
		annotationsAttachment,
		shownAttachments,
		removeShownAttachment,
		isDraggingFiles,
		hasFailedAttachment,
		pendingAttachments,
		attachmentStatus,
		focusComposer,
		onFileInputChange,
	} = useDraftAttachments( {
		draftKey,
		initialAttachments: initialDraft.attachments,
		editing: draftEdit.editing,
		siteId: isField ? undefined : ownerSiteId,
		annotationSiteId: draftEdit.editing ? undefined : annotationSiteId,
		dropTarget: fileDropTarget,
		textareaRef,
		siteFiles,
	} );
	const explicitImage = useMemo(
		() =>
			reply && reply.sessionId === sessionId ? findReplyImage( reply.entryId, entries ) : undefined,
		[ reply, sessionId, entries ]
	);
	const image = reply ? explicitImage : ! draftEdit.editing ? contextImage : undefined;
	const reference =
		image &&
		! attachments.some( ( item ) => item.kind === 'image' && item.dataBase64 === image.dataBase64 )
			? image
			: undefined;
	const imageEntryId = sessionId && image?.entryId;
	const hasAttachments = attachments.length > 0;
	const isAttachingFile = pendingAttachments.length > 0;
	// The account's models say whether one picked from a catalog reads images.
	const { data: aiSettings } = useAiSettings();
	const supportsImages =
		! siteFiles && ! siteAgent
			? modelSupportsImages( aiSettings, sessionProvider, model )
			: undefined;
	const imageNotice: ComposerNotice | undefined =
		supportsImages === false &&
		( reference ||
			attachments.some( ( item ) => item.kind === 'image' ) ||
			stagedNotes.some( ( note ) => note.images.length ) )
			? {
					icon: ModelsIcon,
					message: __( 'This model can’t read images.' ),
					action:
						showModelPicker && ! busy
							? { label: __( 'Models' ), onClick: () => setModelOpen( true ) }
							: undefined,
			  }
			: undefined;
	const currentValidationError =
		validationError?.value === value &&
		validationError.model === model &&
		validationError.attachments === attachments &&
		validationError.notes === stagedNotes
			? validationError.notice
			: null;
	const removeFailedAttachment = () => {
		dismissAttachmentError();
		focusComposer();
	};
	const attachmentNotice: ComposerNotice | undefined = attachmentError
		? {
				message: attachmentError,
				icon: attachmentErrorKind === 'image' ? FileImageIcon : PaperclipIcon,
				onDismiss: removeFailedAttachment,
		  }
		: undefined;
	const sendBlocked = !! blockingComposerNotice || hasFailedAttachment;
	const blocker =
		blockingComposerNotice ??
		( hasFailedAttachment ? attachmentNotice : currentValidationError ?? imageNotice );
	const alertNotice =
		blocker ??
		attachmentNotice ??
		( fallbackNotice?.role === 'alert' ? fallbackNotice : undefined );
	const notice =
		alertNotice ??
		( siteFiles && hasAttachments
			? {
					icon: PaperclipIcon,
					message: __(
						'Anyone with the link can open files uploaded to this site’s Media Library.'
					),
			  }
			: undefined ) ??
		lowCreditNotice ??
		fallbackNotice;
	const errorMessage = alertNotice?.message;
	useEffect( () => {
		if ( errorMessage ) shakeNotice();
	}, [ errorMessage, shakeNotice ] );

	// A layout effect, so the saved draft matches the screen as soon as it changes: the sidebar's
	// New chat reads it, and a click can land before React runs plain effects.
	useLayoutEffect( () => {
		if ( draftEffectInitializedRef.current ) {
			saveComposerDraft( draftKey, {
				...( draftEdit.originalDraft ?? { text: value, reply, thread } ),
				attachments: draftAttachments,
			} );
		} else {
			draftEffectInitializedRef.current = true;
		}
	}, [ draftAttachments, draftKey, value, reply, thread, draftEdit.originalDraft ] );

	// A draft another screen handed over, such as "Create in chat instead" in Settings.
	const pendingDraft = useSyncExternalStore(
		pendingComposerDraftSlot.subscribe,
		pendingComposerDraftSlot.getSnapshot
	);
	useEffect( () => {
		if ( ! pendingDraft || pendingDraft.draftKey !== draftKey ) {
			return;
		}
		// Saved right away, so what comes next finds a draft here before this renders.
		saveComposerDraft( draftKey, {
			text: pendingDraft.text,
			thread: pendingDraft.thread,
			attachments: pendingDraft.attachments ?? draftAttachments,
		} );
		pendingComposerDraftSlot.clear( pendingDraft );
		insertedCursorRef.current = pendingDraft.text.length;
		setValue( pendingDraft.text );
		setThread( pendingDraft.thread );
		if ( pendingDraft.attachments ) restoreAttachments( pendingDraft.attachments );
		textareaRef.current?.focus();
	}, [ draftKey, pendingDraft, draftAttachments, restoreAttachments ] );

	// A name typed in full mentions its bot or person too, as when picked from the list.
	const message = useMemo(
		() =>
			linkTypedMentions( value.trim(), [
				...( bots ?? [] ).map( ( { id, name } ) => ( { type: 'bot' as const, id, name } ) ),
				...( people ?? [] ).map( ( { id, name } ) => ( { type: 'user' as const, id, name } ) ),
			] ),
		[ value, bots, people ]
	);

	const recipientNames = ! draftEdit.editing && recipients?.( message, thread );

	const finishDraftEdit = useCallback(
		( save: boolean ) => {
			const original = draftEdit.finish( save ? { text: message, attachments, reply } : undefined );
			if ( original ) {
				resetEditAttachments( [] );
				setValue( original.text );
				setReply( original.reply );
			}
			textareaRef.current?.focus();
		},
		[ draftEdit, message, attachments, reply, resetEditAttachments ]
	);

	const {
		changeModel,
		pendingModel,
		familySwitchInFlight,
		cancelFamilyChange,
		confirmFamilyChange,
	} = useModelSwitch( {
		model,
		sessionId,
		entries,
		sessionProvider,
		ownerSiteId,
		onSwitchSession,
		onModelChange,
		isModelLocked,
		text: value,
		attachments,
		reply,
	} );

	useEffect( () => {
		if ( autoFocus ) {
			textareaRef.current?.focus();
		}
	}, [ autoFocus, sessionId ] );

	const hasContent =
		value.trim().length > 0 ||
		hasAttachments ||
		!! draftEdit.hasAnnotationComments ||
		( ! draftEdit.editing && stagedNotes.length > 0 );
	const canSteerDraft = busy && steeringAvailable && ! isField && ! draftEdit.editing;

	const send = useCallback(
		async ( delivery?: 'steer' ) => {
			// Read at send time: the preview may have staged notes a moment ago.
			const sentNotes = draftEdit.editing ? [] : getStagedAnnotations( annotationSiteId );
			if (
				sending ||
				savingConfirmations ||
				isAttachingFile ||
				( ! message &&
					attachments.length === 0 &&
					sentNotes.length === 0 &&
					! draftEdit.hasAnnotationComments )
			) {
				return;
			}
			if ( sendBlocked ) {
				showSubmitError();
				return;
			}
			let submission;
			try {
				submission = siteFiles
					? { prompt: message, options: { images: [], files: [], siteAttachments: attachments } }
					: composerSubmission(
							message,
							reference && ! sentNotes.length ? [ ...attachments, reference ] : attachments,
							sentNotes,
							contextImage
					  );
				if ( reference ) validateStudioChatImages( submission.options.images );
				if ( submission.options.images?.length && supportsImages === false ) {
					showSubmitError();
					return;
				}
				if ( draftEdit.editing ) {
					setValidationError( null );
					finishDraftEdit( true );
					return;
				}
			} catch ( error ) {
				showSubmitError();
				setValidationError( {
					notice: { message: ( error as Error ).message, icon: PaperclipIcon },
					value,
					model,
					attachments,
					notes: stagedNotes,
				} );
				return;
			}
			// Cleared up front so a composer remounted before the send is accepted
			// doesn't bring the sent draft back; a failed send restores it.
			setValidationError( null );
			setValue( '' );
			restoreAttachments( [] );
			setReply( undefined );
			setThread( undefined );
			setSending( true );
			try {
				const sentReply =
					reply ??
					( imageEntryId && sessionId
						? { sessionId, entryId: imageEntryId, excerpt: __( 'Sent an image' ) }
						: undefined );
				await onSend( submission.prompt, {
					...submission.options,
					...( sentReply ? { reply: sentReply } : {} ),
					...( thread ? { thread } : {} ),
					...( delivery === 'steer' && canSteerDraft ? { delivery } : {} ),
				} );
			} catch {
				// The parent reports the failure in a toast. Keep the draft even if
				// its site was closed while the request was pending.
				const currentDraft = getComposerDraft( draftKey );
				saveComposerDraft( draftKey, {
					text: currentDraft.text || value,
					attachments: [ ...attachments, ...currentDraft.attachments ],
					reply: currentDraft.reply ?? reply,
					thread: currentDraft.thread ?? thread,
				} );
				setValue( ( current ) => current || value );
				restoreAttachments( ( current ) => [ ...attachments, ...current ] );
				setReply( ( current ) => current ?? reply );
				setThread( ( current ) => current ?? thread );
				showSubmitError();
				return;
			} finally {
				setSending( false );
			}
			if ( annotationSiteId && sentNotes.length ) {
				removeAnnotations(
					annotationSiteId,
					sentNotes.map( ( note ) => note.id )
				);
			}
		},
		[
			value,
			message,
			draftKey,
			sending,
			savingConfirmations,
			isAttachingFile,
			attachments,
			reference,
			contextImage,
			imageEntryId,
			sessionId,
			sendBlocked,
			showSubmitError,
			onSend,
			canSteerDraft,
			reply,
			thread,
			restoreAttachments,
			annotationSiteId,
			model,
			supportsImages,
			stagedNotes,
			draftEdit,
			siteFiles,
			finishDraftEdit,
		]
	);

	useComposerHandle( ref, {
		editDraft( edit ) {
			draftEdit.begin( { text: value, attachments, reply, thread }, edit );
			resetEditAttachments( edit.draft.attachments );
			setValue( edit.draft.text );
			setReply( edit.draft.reply );
		},
		reply,
		setReply,
		setThread,
		value,
		setValue,
		attachments,
		restoreAttachments,
		textareaRef,
		send,
	} );

	const focusTextareaFromShell = useCallback( ( event: ReactMouseEvent< HTMLDivElement > ) => {
		if ( ! shouldShellFocusTextarea( event.target ) ) {
			return;
		}
		event.preventDefault();
		textareaRef.current?.focus();
	}, [] );

	const showRunButton = ( busy && ! hasContent ) || ( resumeQueueAction && ! sending );
	const canSend = hasContent && ! sending && ! savingConfirmations && ! isAttachingFile;
	const steerFirst = canSteerDraft && followUpBehavior === 'steer';
	const sendFromEvent = ( event: KeyboardEvent | MouseEvent ) => {
		const steer = canSteerDraft && steerFirst !== matchesShortcutModifiers( event );
		void send( steer ? 'steer' : undefined );
	};
	const queueMessage = busy && ! steerFirst;
	const threadLabel =
		thread &&
		sprintf(
			/* translators: %s: author of the channel message. */
			__( 'Reply to %s in a thread' ),
			thread.name
		);
	const placeholder =
		threadLabel ??
		placeholderOverride ??
		/* translators: %s: the product name. */
		sprintf( __( 'Work with %s' ), 'WordPress Studio' );
	const shownSuggestion =
		suggestion &&
		! busy &&
		! thread &&
		! draftEdit.editing &&
		! placeholderBusy &&
		! voice.getLevel &&
		editorValue.length === 0
			? suggestion
			: undefined;
	const sendLabel = steerFirst
		? __( 'Steer message' )
		: queueMessage
		? __( 'Queue message' )
		: resumeQueueAction
		? __( 'Add to queue' )
		: __( 'Send message' );
	const addButton = <IconButton label={ __( 'Add' ) } icon={ <PlusIcon /> } />;
	const trayOpen =
		sheet.open || ( showModelPicker && modelOpen ) || ( showAgentPicker && agentOpen );
	const changePickerOpen = ( setOpen: ( open: boolean ) => void ) => ( open: boolean ) => {
		if ( open && ( sheet.open || addSearch ) ) closeCommandSheet();
		setOpen( open );
	};
	const canUseInline =
		! isField &&
		! reply &&
		! shownAttachments.length &&
		! isAttachingFile &&
		! hasFailedAttachment &&
		! draftEdit.editing;
	useInlineComposer( canUseInline && ! value.includes( '\n' ) ? shellRef : null );

	return (
		<Popover.Root
			open={ sheet.open }
			onOpenChange={ ( open, details ) => {
				if ( details.reason === 'trigger-press' && ( ! addSearch || ! sheet.open ) ) {
					const start = addSearch?.start ?? textareaRef.current?.selectionStart ?? value.length;
					sheet.openAdd( start, addSearch?.end ?? textareaRef.current?.selectionEnd ?? start );
					setModelOpen( false );
				} else if ( ! open ) {
					closeCommandSheet();
				}
			} }
			onOpenChangeComplete={ ( open ) => {
				const pending = pendingCommandRef.current;
				pendingCommandRef.current = undefined;
				if ( ! open ) {
					pending?.();
				}
			} }
		>
			{ thread && (
				<ThreadReply
					thread={ thread }
					onKeyDown={ cancelThread }
					onCancel={ () => {
						setThread( undefined );
						textareaRef.current?.focusAtEnd();
					} }
				/>
			) }
			<div
				className={ styles.root }
				ref={ setRootNode }
				onKeyDown={ cancelThread }
				data-tour={ isField || alertNotice ? undefined : 'composer' }
				data-tour-annotations={ ( ! isField && stagedNotes.length > 0 ) || undefined }
				onBlur={ closeSheetOnFocusOut }
				data-tray-open={ sheet.open || undefined }
			>
				{ ( recipients || noBotAsked ) && (
					<div role="status" className={ styles.replyStatus }>
						{ noBotAsked && ! value
							? __( 'No bot was asked to answer. Mention a bot to get a reply.' )
							: recipientNames && recipientNames.length > 0
							? sprintf(
									/* translators: %s: names of the recipients. */ __( 'To %s' ),
									new Intl.ListFormat( document.documentElement.lang || undefined ).format( [
										...new Set( recipientNames ),
									] )
							  )
							: null }
					</div>
				) }
				<VisuallyHidden role="status" aria-atomic="true">
					{ attachmentStatus }
				</VisuallyHidden>
				{ notice || queue ? (
					<NoticeTab
						notice={ notice }
						blocking={ !! blocker }
						role={ alertNotice ? 'alert' : 'status' }
						feedback={ submitFeedback ?? noticeFeedback }
						hidden={ trayOpen }
						tour={ ! isField && !! alertNotice }
					>
						{ queue }
					</NoticeTab>
				) : null }
				<InputGroup
					ref={ attachShell }
					data-control-shape="round"
					variant="composer"
					data-chat={ ! isField || undefined }
					data-submit-error={ !! submitFeedback || undefined }
					className={ styles.shell }
					onMouseDown={ focusTextareaFromShell }
				>
					{ isDraggingFiles && fileDropTarget
						? createPortal( <DropOverlay>{ __( 'Drop to attach' ) }</DropOverlay>, fileDropTarget )
						: null }
					{ reply ? (
						<AttachmentChip variant="outline" className={ styles.replyContext }>
							<AttachmentChipTrigger
								nativeButton={ false }
								role="link"
								render={
									<a
										href={ `/sessions/${ encodeURIComponent(
											reply.sessionId
										) }?message=${ encodeURIComponent( reply.entryId ) }` }
									/>
								}
								onClick={ ( event ) => {
									if (
										onOpenReply &&
										! ( event.metaKey || event.ctrlKey || event.shiftKey || event.altKey )
									) {
										event.preventDefault();
										onOpenReply( reply );
									}
								} }
								title={ getMessagePreview( reply.excerpt ) }
							>
								<span className={ styles.replyText }>{ getMessagePreview( reply.excerpt ) }</span>
							</AttachmentChipTrigger>
							<AttachmentRemoveButton
								variant="inset"
								label={ __( 'Remove reply' ) }
								onClick={ () => setReply( undefined ) }
							/>
						</AttachmentChip>
					) : null }
					{ shownAttachments.length || pendingAttachments.length ? (
						<AttachmentChips
							attachments={ shownAttachments }
							pendingAttachments={ pendingAttachments }
							onReturnFocus={ focusComposer }
							annotationsAttachment={ annotationsAttachment }
							annotationSiteId={ annotationSiteId }
							onRemove={ removeShownAttachment }
						/>
					) : null }
					<div className={ styles.inputArea }>
						{ editorValue.length === 0 && ! voice.getLevel ? (
							shownSuggestion ? (
								<span className={ styles.suggestion } aria-hidden="true">
									<span className={ styles.suggestionText }>{ shownSuggestion }</span>
									<Kbd>{ __( 'Tab' ) }</Kbd>
								</span>
							) : (
								<span className={ styles.placeholder } aria-hidden="true">
									<span className={ placeholderBusy ? 'studio-shimmer' : undefined }>
										{ placeholder }
									</span>
								</span>
							)
						) : null }
						<SkillEditor
							ref={ textareaRef }
							skills={ sheet.skills }
							placeholder={ shownSuggestion ?? placeholder }
							aria={ {
								'aria-description': shownSuggestion
									? __( 'Press Tab to use the suggested message.' )
									: undefined,
								'aria-keyshortcuts': canSteerDraft
									? isAppleOS()
										? 'Meta+Enter'
										: 'Control+Enter'
									: undefined,
								'aria-label': threadLabel ?? ariaLabel ?? __( 'Message WordPress Studio' ),
								'aria-autocomplete': 'list',
								'aria-haspopup': 'listbox',
								'aria-expanded': sheet.open,
								'aria-controls': sheet.open ? slashListId : undefined,
								'aria-activedescendant': sheet.activeCommand
									? `${ slashListId }-${ sheet.activeCommand.value }`
									: undefined,
							} }
							value={ editorValue }
							draftBeforeSearch={ addSearch ? value : undefined }
							onChange={ ( text, endsInSkill ) => {
								if ( addSearch ) {
									const prefix = addSearch.fragment ? addPrefix : beforeAdd;
									const suffix = addSearch.fragment ? addSuffix : addTail;
									if ( text.startsWith( prefix ) && text.endsWith( suffix ) ) {
										const fragment = text.slice( prefix.length, text.length - suffix.length );
										if ( /^[\w-]+$/.test( fragment ) ) {
											if ( prefix !== addPrefix || suffix !== addSuffix ) {
												insertedCursorRef.current = addPrefix.length + fragment.length;
											}
											sheet.updateAdd( fragment );
											return;
										}
										if ( ! fragment && addSearch.fragment ) {
											sheet.updateAdd( '' );
											return;
										}
									}
									sheet.close();
								}
								setValue( text );
								sheet.onDraftChange( endsInSkill ? text : null );
							} }
							onPaste={ pasteHandlers.onPaste }
							onKeyDown={ ( event ) => {
								if ( isImeComposing( event ) ) {
									return;
								}
								if (
									sheet.open &&
									handleCommandKey(
										event,
										sheet.groups,
										sheet.highlight,
										sheet.setHighlight,
										runCommand
									)
								) {
									return;
								}
								if ( event.key === 'Escape' && sheet.open ) {
									return;
								}
								if ( event.key === 'Escape' && addSearch ) {
									event.preventDefault();
									closeCommandSheet();
									return;
								}
								if ( event.key === 'Enter' && ( sheet.open || addSearch ) ) {
									event.preventDefault();
									return;
								}
								if ( event.key === 'Escape' && draftEdit.editing ) {
									event.preventDefault();
									finishDraftEdit( false );
									return;
								}
								const plainKey =
									! event.shiftKey && ! event.altKey && ! event.ctrlKey && ! event.metaKey;
								if (
									shownSuggestion &&
									plainKey &&
									( event.key === 'Tab' || event.key === 'Escape' )
								) {
									event.preventDefault();
									if ( event.key === 'Tab' ) setValue( shownSuggestion );
									onDismissSuggestion?.();
									return;
								}
								if ( event.key === 'Escape' && busy ) {
									event.preventDefault();
									void onInterrupt();
									return;
								}
								if ( ! isField && event.key === 'Enter' && ! event.shiftKey ) {
									event.preventDefault();
									sendFromEvent( event.nativeEvent );
								}
							} }
						/>
						{ voice.getLevel ? (
							<VoiceWaveform
								getLevel={ voice.getLevel }
								className={ editorValue ? styles.waveform : styles.emptyWaveform }
							/>
						) : null }
					</div>
					<div className={ styles.leftActions }>
						{ siteFiles ? (
							<IconButton
								label={ __( 'Add files' ) }
								icon={ <PaperclipIcon /> }
								onClick={ () => fileInputRef.current?.click() }
							/>
						) : (
							<Popover.Trigger render={ addButton } />
						) }
						<input
							ref={ fileInputRef }
							type="file"
							multiple
							className={ styles.fileInput }
							aria-label={ __( 'Upload attachments' ) }
							onChange={ onFileInputChange }
						/>
					</div>
					<div className={ styles.rightActions }>
						{ showAgentPicker && (
							<PickerOptions
								label={ __( 'Agent' ) }
								menuLabel={ __( 'Choose an agent' ) }
								options={ [
									...( offerStudioAgent
										? [
												{
													id: '',
													name: __( 'Studio' ),
													icon: <StudioIcon className={ styles.agentIcon } />,
												},
										  ]
										: [] ),
									...( siteAgents ?? [] ).map( ( { id, name, icon } ) => ( {
										id: `site:${ id }`,
										name,
										icon: ( icon || showInitials ) && <AgentAvatar name={ name } icon={ icon } />,
									} ) ),
								] }
								value={ siteAgent ? `site:${ siteAgent.agentId }` : '' }
								onChange={ ( id ) => onAgentChange?.( id ? { agentId: id.slice( 5 ) } : null ) }
								disabled={ busy || sending || ! onAgentChange || ! hasOtherAgent }
								anchor={ rootNode }
								open={ agentOpen }
								onOpenChange={ changePickerOpen( setAgentOpen ) }
							/>
						) }
						{ showModelPicker &&
							( siteAgent && siteModels ? (
								<PickerOptions
									label={ __( 'Model' ) }
									menuLabel={ __( 'Choose a model' ) }
									options={ siteModels }
									value={ siteAgent.model ?? '' }
									onChange={ ( model ) =>
										onSiteModelChange
											? onSiteModelChange( model )
											: onAgentChange?.( { agentId: siteAgent.agentId, model } )
									}
									disabled={ busy || sending || ! ( onSiteModelChange || onAgentChange ) }
									anchor={ rootNode }
									open={ modelOpen }
									onOpenChange={ changePickerOpen( setModelOpen ) }
								/>
							) : (
								<ModelPicker
									open={ modelOpen }
									onOpenChange={ changePickerOpen( setModelOpen ) }
									model={ model }
									providers={ providers }
									sessionProvider={ sessionProvider }
									isModelLocked={ isModelLocked }
									disabled={ busy }
									anchor={ rootNode }
									onChange={ changeModel }
									thinking={ thinking }
									onThinkingChange={ onThinkingChange }
								/>
							) ) }
						<VoiceInputButton voice={ voice } />
						{ draftEdit.editing ? (
							<>
								<Button variant="ghost" onClick={ () => finishDraftEdit( false ) }>
									{ __( 'Cancel' ) }
								</Button>
								<Button variant="accent" disabled={ ! canSend } onClick={ () => void send() }>
									{ __( 'Save' ) }
								</Button>
							</>
						) : isField ? null : (
							<>
								{ showRunButton && (
									<RunButton
										isInterrupting={ isInterrupting }
										onStop={ () => void onInterrupt() }
										resumeQueueAction={ resumeQueueAction }
										secondary={ hasContent }
									/>
								) }
								{ ( ! showRunButton || hasContent ) && (
									<SendButton
										label={ sendLabel }
										steerFirst={ steerFirst }
										tooltipLabel={
											steerFirst ? __( 'Steer' ) : queueMessage ? __( 'Queue' ) : undefined
										}
										canSend={ canSend }
										hasError={ !! submitFeedback }
										steeringAvailable={ canSteerDraft }
										onSend={ sendFromEvent }
									/>
								) }
							</>
						) }
					</div>
				</InputGroup>
				<ComposerTray
					label={ __( 'Commands' ) }
					groups={ sheet.groups }
					highlighted={ sheet.highlight }
					onHighlight={ sheet.setHighlight }
					onSelect={ runCommand }
					id={ slashListId }
					anchor={ rootNode }
					initialFocus={ false }
					finalFocus={ () => {
						const editor = textareaRef.current?.element;
						return agentOpen ||
							modelOpen ||
							pendingCommandRef.current ||
							editor === document.activeElement
							? false
							: editor ?? null;
					} }
				/>
			</div>
			<FamilySwitchConfirmDialog
				pendingModel={ pendingModel }
				inFlight={ familySwitchInFlight }
				onCancel={ cancelFamilyChange }
				onConfirm={ () => void confirmFamilyChange() }
			/>
		</Popover.Root>
	);
} );

export const Composer = forwardRef< ComposerHandle, ComposerProps >(
	function Composer( props, ref ) {
		return <ComposerContent key={ props.draftKey ?? props.sessionId } { ...props } ref={ ref } />;
	}
);
