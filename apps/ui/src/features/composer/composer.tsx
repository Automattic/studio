import { validateStudioChatImages } from '@studio/agent/protocol/chat-images';
import { findReplyImage, type ReplyImage } from '@/data/image-reply';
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
	Popover,
	IconButton,
	StudioIcon,
	VisuallyHidden,
} from '@studio/ds';
import { useSubmitFeedback } from '@studio/ds/hooks';
import { FileImageIcon, ModelsIcon, PaperclipIcon, PlusIcon } from '@studio/ds/icons';
import { type ProviderId, type SiteAgent } from '@studio/providers';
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
	type MouseEvent as ReactMouseEvent,
	type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { modelSupportsImages, useAiSettings } from '@/data/queries/use-ai-settings';
import type { ChatConfirmationCommand } from '@/data/queries/use-chat-confirmation-command';
import { useIsOutOfAiCredits } from '@/data/queries/use-is-out-of-ai-credits';
import { useUserSkillCommands } from '@/data/queries/use-site-agent-files';
import { useOpenSettings } from '@/data/use-open-settings';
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
	questionDrafts,
	saveComposerDraft,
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
import { useCommandSheet } from '@/features/composer/use-command-sheet';
import { useComposerDraftEdit } from '@/features/composer/use-composer-draft-edit';
import { useComposerHandle, type ComposerHandle } from '@/features/composer/use-composer-handle';
import { useDraftAttachments } from '@/features/composer/use-draft-attachments';
import { useInlineComposer } from '@/features/composer/use-inline-composer';
import { useLowCreditNotice } from './use-low-credit-notice';
import { useModelAccess } from '@/features/composer/use-model-access';
import { useModelSwitch } from '@/features/composer/use-model-switch';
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
	questionSlotRef?: ( node: HTMLDivElement | null ) => void;
	question?: {
		id: string;
		text: string;
		selectedAnswer?: string;
		sending?: boolean;
		current: number;
		total: number;
		answer: ( text: string ) => void | Promise< boolean >;
		skip: () => void;
	} | null;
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
	onStartSite?: () => void;
	onStopSite?: () => void;
	onAnnotate?: () => void;
	annotationDisabled?: boolean;
	siteActionDisabled?: boolean;
	// The side of the site the chat works on: a live site has no folder, and no server to start.
	environment?: 'local' | 'live';
	siteAgents?: SiteAgent[];
	siteAgent?: SiteAgentSelection;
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
		busy,
		question,
		questionSlotRef,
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
		onStartSite,
		onStopSite,
		onAnnotate,
		annotationDisabled = false,
		siteActionDisabled = false,
		environment = 'local',
		siteAgents,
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

	const { sessionProvider, providers, isModelLocked } = useModelAccess( {
		sessionId,
		entries,
		provider,
	} );
	const selectedAgent = siteAgents?.find( ( agent ) => agent.id === siteAgent?.agentId );
	const siteModels = selectedAgent?.models;
	const showAgentPicker = ! isField && ! draftEdit.editing && !! siteAgents?.length;
	const showModelPicker =
		! draftEdit.editing && ( siteAgent ? !! siteModels?.length : providers.length > 0 );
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
		userSkills,
		commands: getComposerCommands( {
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

	// Replaces the `/fragment` before the cursor: a skill lands as `/name`, an
	// action runs and leaves the draft without its fragment.
	const runCommand = ( name: string ) => {
		closeCommandSheet();
		const mention = sheet.chats.find( ( chat ) => chat.value === name )?.token;
		const start = addSearch?.start ?? textareaRef.current?.selectionStart ?? value.length;
		const end = addSearch?.end ?? textareaRef.current?.selectionEnd ?? start;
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
	const supportsImages = ! siteAgent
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
	const notice = alertNotice ?? lowCreditNotice ?? fallbackNotice;
	const errorMessage = alertNotice?.message;
	useEffect( () => {
		if ( errorMessage ) shakeNotice();
	}, [ errorMessage, shakeNotice ] );

	const canAnswer =
		! reply && ! contextImage && ! hasAttachments && ! stagedNotes.length && ! draftEdit.editing;
	const answerTarget = canAnswer ? question : null;
	const questionTray = canAnswer ? questionSlotRef : undefined;
	const answeringBatch = !! questionTray && !! answerTarget && answerTarget.total > 1;
	const questionDescriptionId = useId();
	const activeAnswerId = useRef< string | undefined >( undefined );
	const answerId = answerTarget?.id;
	const chatText = useRef( '' );
	const answerDrafts = useRef< Record< string, string > >( {} );
	useLayoutEffect( () => {
		if ( draftEdit.editing ) return;
		const previous = activeAnswerId.current;
		if ( previous && ( answerDrafts.current[ previous ] ?? '' ) !== value ) {
			if ( value ) answerDrafts.current[ previous ] = value;
			else delete answerDrafts.current[ previous ];
			if ( draftKey ) questionDrafts.set( draftKey, answerDrafts.current );
		}
		if ( previous === answerId ) return;
		activeAnswerId.current = answerId;
		if ( answerId ) {
			if ( ! previous ) {
				chatText.current = value;
				if ( draftKey ) answerDrafts.current = questionDrafts.get( draftKey ) ?? {};
			}
			setValue( answerDrafts.current[ answerId ] ?? '' );
		} else {
			setValue( question ? chatText.current : chatText.current || value );
			if ( ! question ) {
				answerDrafts.current = {};
				if ( draftKey ) questionDrafts.delete( draftKey );
				if (
					document.activeElement === document.body ||
					rootNode?.contains( document.activeElement )
				) {
					textareaRef.current?.focus();
				}
			}
		}
	}, [ answerId, question, rootNode, value, draftKey, draftEdit.editing ] );

	// A layout effect, so the saved draft matches the screen as soon as it changes: the sidebar's
	// New chat reads it, and a click can land before React runs plain effects.
	useLayoutEffect( () => {
		if ( activeAnswerId.current ) return;
		if ( draftEffectInitializedRef.current ) {
			saveComposerDraft( draftKey, {
				...( draftEdit.originalDraft ?? { text: value, reply } ),
				attachments: draftAttachments,
			} );
		} else {
			draftEffectInitializedRef.current = true;
		}
	}, [ draftAttachments, draftKey, value, reply, draftEdit.originalDraft, answerId ] );

	// A draft another screen handed over, such as "Create in chat instead" in Settings.
	const pendingDraft = useSyncExternalStore(
		pendingComposerDraftSlot.subscribe,
		pendingComposerDraftSlot.getSnapshot
	);
	useEffect( () => {
		if ( ! pendingDraft || pendingDraft.draftKey !== draftKey ) {
			return;
		}
		pendingComposerDraftSlot.clear( pendingDraft );
		insertedCursorRef.current = pendingDraft.text.length;
		setValue( pendingDraft.text );
		if ( pendingDraft.attachments ) restoreAttachments( pendingDraft.attachments );
		textareaRef.current?.focus();
	}, [ draftKey, pendingDraft, restoreAttachments ] );

	const finishDraftEdit = useCallback(
		( save: boolean ) => {
			const original = draftEdit.finish(
				save ? { text: value.trim(), attachments, reply } : undefined
			);
			if ( original ) {
				resetEditAttachments( [] );
				setValue( original.text );
				setReply( original.reply );
			}
			textareaRef.current?.focus();
		},
		[ draftEdit, value, attachments, reply, resetEditAttachments ]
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
		!! answerTarget?.selectedAnswer ||
		value.trim().length > 0 ||
		hasAttachments ||
		!! draftEdit.hasAnnotationComments ||
		( ! draftEdit.editing && stagedNotes.length > 0 );
	const canSteerDraft =
		busy && steeringAvailable && ! isField && ! draftEdit.editing && ! answerTarget;

	const send = useCallback(
		async ( delivery?: 'steer' | 'queue' ) => {
			const trimmed = value.trim();
			const answer =
				delivery !== 'queue' && answerTarget && ( trimmed || answerTarget.selectedAnswer );
			// Read at send time: the preview may have staged notes a moment ago.
			const sentNotes = draftEdit.editing ? [] : getStagedAnnotations( annotationSiteId );
			if (
				sending ||
				savingConfirmations ||
				isAttachingFile ||
				( ! trimmed &&
					! answer &&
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
			if ( answerTarget && answer && ! sentNotes.length ) {
				if ( answerTarget.sending ) return;
				setValidationError( null );
				setValue( '' );
				const accepted = answerTarget.answer( answer );
				if ( answerTarget.current < answerTarget.total ) focusComposer();
				if ( accepted && ! ( await accepted ) && activeAnswerId.current === answerTarget.id ) {
					setValue( ( current ) => current || value );
					showSubmitError();
				}
				return;
			}
			let submission;
			try {
				submission = composerSubmission(
					trimmed,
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
				} );
				setValue( ( current ) => current || value );
				restoreAttachments( ( current ) => [ ...attachments, ...current ] );
				setReply( ( current ) => current ?? reply );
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
			answerTarget,
			focusComposer,
			onSend,
			canSteerDraft,
			reply,
			restoreAttachments,
			annotationSiteId,
			model,
			supportsImages,
			stagedNotes,
			draftEdit,
			finishDraftEdit,
		]
	);

	useComposerHandle( ref, {
		editDraft( edit ) {
			draftEdit.begin( { text: value, attachments, reply }, edit );
			resetEditAttachments( edit.draft.attachments );
			setValue( edit.draft.text );
			setReply( edit.draft.reply );
		},
		reply,
		setReply,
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
	const canSend =
		hasContent &&
		! answerTarget?.sending &&
		! sending &&
		! savingConfirmations &&
		! isAttachingFile;
	const steerFirst = canSteerDraft && followUpBehavior === 'steer';
	const sendFromEvent = ( event: KeyboardEvent | MouseEvent ) => {
		if ( busy && answerTarget && matchesShortcutModifiers( event ) ) {
			void send( 'queue' );
			return;
		}
		const steer = canSteerDraft && steerFirst !== matchesShortcutModifiers( event );
		void send( steer ? 'steer' : undefined );
	};
	const placeholder = answerTarget
		? __( 'Your answer' )
		: placeholderOverride ??
		  /* translators: %s: the product name. */
		  sprintf( __( 'Work with %s' ), 'WordPress Studio' );
	const addButton = <IconButton label={ __( 'Add' ) } icon={ <PlusIcon /> } />;
	const trayOpen =
		sheet.open || ( showModelPicker && modelOpen ) || ( showAgentPicker && agentOpen );
	const changePickerOpen = ( setOpen: ( open: boolean ) => void ) => ( open: boolean ) => {
		if ( open && ( sheet.open || addSearch ) ) closeCommandSheet();
		setOpen( open );
	};
	const canUseInline =
		! answeringBatch &&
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
			<div
				className={ styles.root }
				ref={ setRootNode }
				data-tour={ isField || alertNotice ? undefined : 'composer' }
				data-tour-annotations={ ( ! isField && stagedNotes.length > 0 ) || undefined }
				onBlur={ closeSheetOnFocusOut }
				data-tray-open={ sheet.open || undefined }
			>
				<VisuallyHidden role="status" aria-atomic="true">
					{ attachmentStatus }
				</VisuallyHidden>
				<VisuallyHidden id={ questionDescriptionId } role="status" aria-atomic="true">
					{ answerTarget?.text }
				</VisuallyHidden>
				{ notice || queue || questionTray ? (
					<NoticeTab
						notice={ notice }
						questionSlotRef={ questionTray }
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
					data-answering={ answeringBatch || undefined }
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
						{ editorValue.length === 0 ? (
							<span className={ styles.placeholder } aria-hidden="true">
								<span
									className={ placeholderBusy && ! answerTarget ? 'studio-shimmer' : undefined }
								>
									{ placeholder }
								</span>
							</span>
						) : null }
						<SkillEditor
							ref={ textareaRef }
							skills={ sheet.skills }
							placeholder={ placeholder }
							aria={ {
								'aria-keyshortcuts':
									canSteerDraft || ( busy && answerTarget )
										? isAppleOS()
											? 'Meta+Enter'
											: 'Control+Enter'
										: undefined,
								'aria-describedby': answerTarget ? questionDescriptionId : undefined,
								'aria-label': ariaLabel ?? __( 'Message WordPress Studio' ),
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
					</div>
					<div className={ styles.leftActions }>
						<Popover.Trigger render={ addButton } />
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
						{ ! answeringBatch && showAgentPicker && (
							<PickerOptions
								label={ __( 'Agent' ) }
								menuLabel={ __( 'Choose an agent' ) }
								options={ [
									{
										id: '',
										name: __( 'Studio' ),
										icon: <StudioIcon className={ styles.agentIcon } />,
									},
									...( siteAgents ?? [] ).map( ( { id, name, icon } ) => ( {
										id: `site:${ id }`,
										name,
										icon: icon && <img className={ styles.agentIcon } src={ icon } alt="" />,
									} ) ),
								] }
								value={ siteAgent ? `site:${ siteAgent.agentId }` : '' }
								onChange={ ( id ) => onAgentChange?.( id ? { agentId: id.slice( 5 ) } : null ) }
								disabled={ busy || sending || ! onAgentChange }
								anchor={ rootNode }
								open={ agentOpen }
								onOpenChange={ changePickerOpen( setAgentOpen ) }
							/>
						) }
						{ ! answeringBatch &&
							showModelPicker &&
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
								{ answeringBatch && (
									<Button
										variant="muted-ghost"
										disabled={ answerTarget.sending }
										onClick={ answerTarget.skip }
									>
										{ __( 'Skip' ) }
									</Button>
								) }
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
										busy={ busy }
										answering={ !! answerTarget }
										steerFirst={ steerFirst }
										addToQueue={ !! resumeQueueAction }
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
