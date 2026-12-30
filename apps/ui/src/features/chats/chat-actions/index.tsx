import {
	aiSessionBelongsToSite,
	findAiSessionOwnerSite,
} from '@studio/agent/protocol/sessions/owner-site';
import { Menu } from '@studio/ds';
import { ArchiveIcon, PinIcon, EyeIcon, PencilIcon, UnpinIcon, EyeOffIcon } from '@studio/ds/icons';
import { useNavigate, useRouter } from '@tanstack/react-router';
import { __ } from '@wordpress/i18n';
import { displayShortcut } from '@wordpress/keycodes';
import { useState, type ReactNode } from 'react';
import { useArchiveConfirmation } from './archive-confirmation';
import {
	useSessionsBusy,
	useSessionsNeedingInput,
	useSiteAgentActivity,
} from '@/data/agent-runs/use-agent-run';
import { errorMessage, toast } from '@/data/app-messages';
import { useSessions, useUpdateSessionMetadata } from '@/data/queries/use-sessions';
import {
	chatPinKey,
	orderChats,
	useSidebarPins,
	useSidebarPreferences,
} from '@/data/queries/use-sidebar-pins';
import {
	hasDefaultChannel,
	isDefaultChannelChat,
	useOpenOrganizationChat,
} from '@/data/queries/use-organization-channels';
import { useUserPreferences } from '@/data/queries/use-user-preferences';
import { useConnector } from '@/data/core';
import { useWorkspaceSites } from '@/data/queries/use-live-sites';
import { getSessionTitle } from '@/features/chats/session-view/session-chat-actions';
import { useItemShortcuts } from '@/features/sites';
import { RenameDialog } from '@/features/dialogs';
import type { AiSessionSummary } from '@/data/core';

declare module '@tanstack/react-router' {
	interface HistoryState {
		chatNavigation?: 'recent' | 'pinned' | 'site';
	}
}

export function useLeaveArchivedChat( group?: 'recent' | 'pinned' | 'site' ) {
	const navigate = useNavigate();
	const router = useRouter();
	const sites = useWorkspaceSites();
	const { data: sessions } = useSessions();
	const needingInput = useSessionsNeedingInput();
	const openMain = useOpenOrganizationChat();
	const { capabilities } = useConnector();
	const multiplayer = useUserPreferences().data?.multiplayer;
	const { pins, chatOrder, showRecentChats } = useSidebarPreferences();
	return ( archivedChats: AiSessionSummary[] ) => {
		const match = router.matchRoute(
			{ to: '/sessions/$sessionId' },
			{ includeSearch: false, pending: router.state.status === 'pending' }
		);
		if ( ! match ) return;
		const viewing = archivedChats.find( ( session ) => session.id === match.sessionId );
		if ( ! viewing ) return;
		const archivedIds = new Set( archivedChats.map( ( session ) => session.id ) );
		const site = findAiSessionOwnerSite( sites, viewing );
		if (
			multiplayer &&
			( viewing.channelId || ( capabilities.localMachine && hasDefaultChannel( site ) ) )
		) {
			const chats = ( sessions ?? [] ).filter(
				( chat ) =>
					! chat.archived &&
					! chat.isChannelMain &&
					( !! chat.firstPrompt || chat.id === viewing.id ) &&
					( viewing.channelId
						? chat.channelId === viewing.channelId
						: isDefaultChannelChat( chat, sites, site?.id ) )
			);
			const index = chats.findIndex( ( chat ) => chat.id === viewing.id );
			const next = chats
				.slice( index + 1 )
				.concat( chats.slice( 0, index ) )
				.find( ( chat ) => ! archivedIds.has( chat.id ) );
			const href = router.state.location.href;
			void ( next ? Promise.resolve( next.id ) : openMain( viewing.channelId, true, site ) )
				.then( ( sessionId ) => {
					if ( href === router.state.location.href )
						return navigate( { to: '/sessions/$sessionId', params: { sessionId } } );
				} )
				.catch( ( error ) =>
					toast.error( __( 'Couldn’t open the channel' ), { description: errorMessage( error ) } )
				);
			return;
		}
		const navigation = router.state.location.state.chatNavigation;
		if ( ( group ?? navigation ) === 'recent' && showRecentChats ) {
			const recent = ( sessions ?? [] )
				.filter(
					( session ) =>
						! session.isChannelMain &&
						! session.archived &&
						( session.firstPrompt || session.title || session.id === viewing.id ) &&
						! pins.includes( chatPinKey( session.id ) ) &&
						! needingInput.includes( session.id )
				)
				.sort( ( a, b ) => Date.parse( b.updatedAt ) - Date.parse( a.updatedAt ) )
				.slice( 0, 10 );
			const index = recent.findIndex( ( session ) => session.id === viewing.id );
			if ( index !== -1 ) {
				const next = recent
					.slice( index + 1 )
					.concat( recent.slice( 0, index ) )
					.find( ( session ) => ! archivedIds.has( session.id ) );
				if ( next ) {
					void navigate( {
						to: '/sessions/$sessionId',
						params: { sessionId: next.id },
						state: { chatNavigation: 'recent' },
					} );
					return;
				}
			}
			void navigate( { to: '/leave', search: true } );
			return;
		}
		if ( ! site ) {
			void navigate( { to: '/leave', search: true } );
			return;
		}
		const chats = orderChats(
			( sessions ?? [] ).filter(
				( session ) =>
					!! session.firstPrompt && ! session.archived && aiSessionBelongsToSite( session, site )
			),
			chatOrder[ site.id ]
		).sort(
			( a, b ) =>
				Number( pins.includes( chatPinKey( a.id ) ) ) -
				Number( pins.includes( chatPinKey( b.id ) ) )
		);
		const index = chats.findIndex( ( session ) => session.id === viewing.id );
		const next = chats
			.slice( index + 1 )
			.concat( chats.slice( 0, index ) )
			.find( ( session ) => ! archivedIds.has( session.id ) );
		void navigate(
			next
				? { to: '/sessions/$sessionId', params: { sessionId: next.id } }
				: { to: '/sites/$siteId/new', params: { siteId: site.id } }
		);
	};
}

export function useChatActions( session: AiSessionSummary, group?: 'recent' | 'pinned' | 'site' ) {
	const working = useSiteAgentActivity( [ session.id ] ) === 'working';
	const busy = useSessionsBusy( [ session.id ] );
	const archiveBlocked = !! session.isChannelMain || !! session.archived || busy;
	const requestArchive = useArchiveConfirmation();
	const { mutateAsync } = useUpdateSessionMetadata();
	const leaveArchivedChat = useLeaveArchivedChat( group );
	const [ renaming, setRenaming ] = useState( false );
	const { isPinned, togglePin } = useSidebarPins();

	const update = ( patch: { archived?: boolean; unread?: boolean }, failure: string ) =>
		mutateAsync( { sessionId: session.id, patch } ).then(
			() => true,
			( error ) => {
				toast.error( failure, { description: errorMessage( error ) } );
				return false;
			}
		);

	const archiveChat = async () => {
		if ( ! ( await update( { archived: true }, __( 'Couldn’t archive the chat' ) ) ) ) {
			return;
		}
		toast.success( __( 'Archived chat' ), {
			icon: 'archive',
			durationMs: 10_000,
			action: {
				label: __( 'Undo' ),
				onClick: () => mutateAsync( { sessionId: session.id, patch: { archived: false } } ),
			},
		} );
		leaveArchivedChat( [ session ] );
	};

	const archive = () => {
		if ( ! archiveBlocked ) {
			requestArchive( { sessionIds: [ session.id ], archive: archiveChat } );
		}
	};
	const togglePinned = () => togglePin( chatPinKey( session.id ) );
	const rename = () => {
		if ( ! session.isChannelMain ) setRenaming( true );
	};
	const shortcuts = useItemShortcuts( {
		rename,
		pin: togglePinned,
		archive: archiveBlocked ? undefined : archive,
	} );

	return {
		session,
		working,
		archiveBlocked,
		archive,
		shortcuts,
		pinned: isPinned( chatPinKey( session.id ) ),
		togglePin: togglePinned,
		rename,
		toggleRead: () => void update( { unread: ! session.unread }, __( 'Couldn’t update the chat' ) ),
		renameDialog: (
			<RenameChatDialog
				session={ session }
				open={ renaming }
				onClose={ () => setRenaming( false ) }
			/>
		),
	};
}

type ChatActions = ReturnType< typeof useChatActions >;

export function ChatActionsMenuItems( {
	actions,
	children,
}: {
	actions: ChatActions;
	children?: ReactNode;
} ) {
	return (
		<>
			<Menu.Item onClick={ actions.togglePin }>
				{ actions.pinned ? <UnpinIcon /> : <PinIcon /> }
				{ actions.pinned ? __( 'Unpin' ) : __( 'Pin' ) }
				<Menu.Shortcut>{ displayShortcut.primaryAlt( 'p' ) }</Menu.Shortcut>
			</Menu.Item>
			<Menu.Item onClick={ actions.rename }>
				<PencilIcon />
				{ __( 'Rename' ) }
				<Menu.Shortcut>{ displayShortcut.primaryAlt( 'r' ) }</Menu.Shortcut>
			</Menu.Item>
			<Menu.Item onClick={ actions.toggleRead }>
				{ actions.session.unread ? <EyeIcon /> : <EyeOffIcon /> }
				{ actions.session.unread ? __( 'Mark as read' ) : __( 'Mark as unread' ) }
			</Menu.Item>
			{ children ? (
				<>
					<Menu.Separator />
					{ children }
				</>
			) : null }
			<Menu.Separator />
			<Menu.Item destructive disabled={ actions.archiveBlocked } onClick={ actions.archive }>
				<ArchiveIcon />
				{ __( 'Archive' ) }
				<Menu.Shortcut>{ displayShortcut.primaryShift( 'a' ) }</Menu.Shortcut>
			</Menu.Item>
		</>
	);
}

export function ActiveChatShortcuts( { session }: { session: AiSessionSummary } ) {
	const actions = useChatActions( session );
	return (
		<>
			<span hidden { ...actions.shortcuts } data-item-shortcuts-active="chat" />
			{ actions.renameDialog }
		</>
	);
}

// Stays mounted so it animates open and closed like the other dialogs; the
// form remounts on each open, starting from the current title. It stays open
// while the new name saves, and on a failure.
function RenameChatDialog( {
	session,
	open,
	onClose,
}: {
	session: AiSessionSummary;
	open: boolean;
	onClose: () => void;
} ) {
	const update = useUpdateSessionMetadata( session.id );
	return (
		<RenameDialog
			open={ open }
			onClose={ onClose }
			title={ __( 'Rename chat' ) }
			name={ getSessionTitle( session ) }
			inputLabel={ __( 'Chat title' ) }
			failure={ __( 'Couldn’t rename chat' ) }
			allowEmpty
			onSave={ ( title ) => update.mutateAsync( { sessionId: session.id, patch: { title } } ) }
		/>
	);
}
