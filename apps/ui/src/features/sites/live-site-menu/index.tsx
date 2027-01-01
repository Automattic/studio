import {
	AlertDialog,
	Button,
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	Field,
	FieldError,
	Input,
	Menu,
	ToolbarButton,
} from '@studio/ds';
import {
	BookOpenIcon,
	ChevronDownIcon,
	ExternalLinkIcon,
	GlobeIcon,
	PencilIcon,
	TrashIcon,
	UsersIcon,
} from '@studio/ds/icons';
import { getProvider } from '@studio/providers';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { __, sprintf } from '@wordpress/i18n';
import { displayShortcut } from '@wordpress/keycodes';
import { useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { friendlyErrorMessage, knownErrorDescription, toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { deleteLivePreview } from '@/data/live-preview';
import { getLiveSiteDomain, updateSidebarSite } from '@/data/queries/use-live-sites';
import { accountSitesQueryKey } from '@/data/queries/use-remote-sites';
import { getEnvironmentLabel, getSiteType, siteIcons } from '@/data/site-environment';
import { getRemoteSiteName } from '@/data/remote-site-name';
import { sitePinKey, useSidebarPreferences, useSidebarPins } from '@/data/queries/use-sidebar-pins';
import { useIsSiteBusy } from '@/data/queries/use-sites';
import { useUserPreferences } from '@/data/queries/use-user-preferences';
import { canStartSiteChat, useOpenNewChat } from '@/data/use-open-site';
import { CopyLinkMenuItem } from '@/features/clipboard';
import { getRemoteSiteScreenshot, SiteCard } from '@/features/site-card';
import { useItemShortcuts } from '@/features/sites/use-item-shortcuts';
import { useDeleteBlockedReason } from '../site-menu';
import { SiteNewChatMenuItem, SitePinMenuItem } from '../site-menu/shared-items';
import styles from '../site-menu/style.module.css';
import { SiteInvitesDialog } from '../site-invites';
import { useSiteSectionMenu } from '../site-section-menu';
import type { SiteDetails } from '@/data/core';

// What a live site offers: its chats, and the site itself on its host.
export function useLiveSiteActions( site: SiteDetails, { onOpen }: { onOpen?: () => void } = {} ) {
	const connector = useConnector();
	const openNewChat = useOpenNewChat();
	const navigate = useNavigate();
	const { isPinned, togglePin } = useSidebarPins();
	const [ removing, setRemoving ] = useState< 'remove' | 'delete' >();
	const url = site.liveRemote?.site.preview?.shareUrl ?? site.url ?? '';
	const { wpcomDashboardUrl } = site;
	const remote = site.liveRemote;
	const removable =
		remote &&
		( ! getProvider( remote.provider ).account ||
			( remote.site.inSidebar && ! remote.site.preview ) );
	const deletable =
		remote?.provider === 'wpcom' &&
		remote.site.preview &&
		( connector.capabilities.localMachine || connector.removeLiveSite );
	const [ inviting, setInviting ] = useState( false );
	const { data: preferences } = useUserPreferences();
	// Only a server Studio runs commands on can take invites from here.
	const canInvite =
		!! preferences?.multiplayer && remote?.provider === 'ssh' && !! site.agents?.length;
	const togglePinned = () => togglePin( sitePinKey( site.id ) );
	const [ renaming, setRenaming ] = useState( false );
	const rename = () => setRenaming( true );
	const shortcuts = useItemShortcuts( { pin: togglePinned, rename } );
	return {
		site,
		url,
		shortcuts,
		pinned: isPinned( sitePinKey( site.id ) ),
		newChat: () => {
			onOpen?.();
			openNewChat( site.id );
		},
		knowledge:
			preferences?.multiplayer && remote && site.agents?.length
				? () => {
						onOpen?.();
						void navigate( { to: '/workspace/knowledge', search: { site: site.id } } );
				  }
				: undefined,
		openSite: () => void connector.openExternalUrl( url, site.id ),
		manageOnWpcom: wpcomDashboardUrl
			? () => void connector.openExternalUrl( wpcomDashboardUrl )
			: undefined,
		togglePin: togglePinned,
		rename,
		renameDialog: renaming && (
			<RenameLiveSiteDialog site={ site } onClose={ () => setRenaming( false ) } />
		),
		invite: canInvite ? () => setInviting( true ) : undefined,
		inviteDialog: inviting && (
			<SiteInvitesDialog site={ site } onClose={ () => setInviting( false ) } />
		),
		remove: removable ? () => setRemoving( 'remove' ) : undefined,
		delete: deletable ? () => setRemoving( 'delete' ) : undefined,
		// Rendered apart from the menu, which closes when the dialog opens.
		removeDialog: removing && remote && (
			<RemoveLiveSiteDialog
				remote={ remote }
				deletes={ removing === 'delete' ? site.id : undefined }
				onClose={ () => setRemoving( undefined ) }
			/>
		),
	};
}

function RenameLiveSiteDialog( { site, onClose }: { site: SiteDetails; onClose: () => void } ) {
	const { siteNames, saveForForm } = useSidebarPreferences();
	const original = getRemoteSiteName( site.liveRemote?.site ?? site );
	const [ name, setName ] = useState( siteNames?.[ site.id ] ?? original );
	const [ saving, setSaving ] = useState( false );
	const [ error, setError ] = useState( '' );
	const errorId = useId();
	const input = useRef< HTMLInputElement >( null );
	const revision = useRef( 0 );
	const failure = __( 'Couldn’t rename site' );
	const dismiss = () => {
		revision.current++;
		onClose();
	};
	const save = async ( event: FormEvent< HTMLFormElement > ) => {
		event.preventDefault();
		if ( saving ) return;
		const form = event.currentTarget;
		const started = revision.current;
		const stillOpen = () => form.isConnected && revision.current === started;
		const trimmed = name.trim();
		const sidebarSiteNameChange = {
			siteId: site.id,
			name: trimmed && trimmed !== original ? trimmed : null,
		};
		setError( '' );
		setSaving( true );
		try {
			await saveForForm( { sidebarSiteNameChange } );
			if ( stillOpen() ) dismiss();
		} catch ( cause ) {
			if ( stillOpen() ) setError( friendlyErrorMessage( cause, failure ) );
			else {
				const description = knownErrorDescription( cause );
				toast.error( failure, description ? { description } : undefined );
			}
		} finally {
			setSaving( false );
		}
	};
	return (
		<Dialog open onOpenChange={ ( open ) => ! open && dismiss() }>
			<DialogContent layout="compact" initialFocus={ input }>
				<form className={ styles.sectionForm } onSubmit={ save }>
					<DialogHeader>
						<DialogTitle>{ __( 'Rename site' ) }</DialogTitle>
						<DialogDescription>
							{ __(
								'This name appears only in your sidebar. Clear it to use the site’s original name.'
							) }
						</DialogDescription>
					</DialogHeader>
					<Field>
						<Input
							ref={ input }
							aria-label={ __( 'Site name' ) }
							aria-invalid={ !! error || undefined }
							aria-describedby={ error ? errorId : undefined }
							placeholder={ original }
							value={ name }
							disabled={ saving }
							onFocus={ ( event ) => event.target.select() }
							onChange={ ( event ) => {
								setName( event.target.value );
								setError( '' );
							} }
						/>
						{ error && <FieldError id={ errorId }>{ error }</FieldError> }
					</Field>
					<DialogFooter>
						<DialogClose render={ <Button variant="outline" /> } disabled={ saving }>
							{ __( 'Cancel' ) }
						</DialogClose>
						<Button variant="accent" type="submit" loadingMode="replace" loading={ saving }>
							{ __( 'Save' ) }
						</Button>
					</DialogFooter>
				</form>
			</DialogContent>
		</Dialog>
	);
}

function RemoveLiveSiteDialog( {
	remote,
	deletes,
	onClose,
}: {
	remote: NonNullable< SiteDetails[ 'liveRemote' ] >;
	// The site to delete on WordPress.com, rather than take out of the sidebar.
	deletes?: string;
	onClose: () => void;
} ) {
	const connector = useConnector();
	const queryClient = useQueryClient();
	const cancel = useRef< HTMLButtonElement >( null );
	const { saveAsync } = useSidebarPreferences();
	const { provider, site } = remote;
	const name = getRemoteSiteName( site );
	const domain = getLiveSiteDomain( site );
	const remove = useMutation( {
		mutationFn: async () => {
			if ( deletes ) {
				await deleteLivePreview( connector, deletes, site );
			} else {
				await connector.removeRemoteSite( provider, site.id );
			}
		},
		onSuccess: async () => {
			if ( deletes ) {
				await Promise.all( [
					saveAsync( { sidebarSiteNameChange: { siteId: deletes, name: null } } ),
					queryClient.invalidateQueries( { queryKey: accountSitesQueryKey( provider ) } ),
				] );
			} else {
				await updateSidebarSite( queryClient, provider, site.id, false );
			}
			onClose();
		},
	} );
	return (
		<AlertDialog open onOpenChange={ ( next ) => ! next && onClose() }>
			<DialogContent layout="compact" initialFocus={ cancel }>
				<DialogHeader>
					<DialogTitle>
						{ sprintf(
							deletes
								? /* translators: %s: site name. */ __( 'Delete %s?' )
								: /* translators: %s: site name. */ __( 'Remove %s from the sidebar?' ),
							name
						) }
					</DialogTitle>
					<DialogDescription>
						{ deletes
							? __(
									'WordPress.com permanently deletes this preview. You can still read your chats.'
							  )
							: getProvider( provider ).account
							? __(
									'Your site and chats are saved. To see them again, choose Add site, then Existing site.'
							  )
							: __(
									'You can add this site back and pick up your chats. The site stays on its server, and publishing connections keep working.'
							  ) }
					</DialogDescription>
				</DialogHeader>
				{ deletes && (
					<SiteCard
						title={ name }
						description={ domain !== name ? domain : undefined }
						thumbnailUrl={ getRemoteSiteScreenshot( site ) }
						fallback={ <GlobeIcon /> }
					/>
				) }
				{ remove.error && <p role="alert">{ remove.error.message }</p> }
				<DialogFooter>
					<Button ref={ cancel } disabled={ remove.isPending } onClick={ onClose }>
						{ __( 'Cancel' ) }
					</Button>
					<Button
						variant={ deletes ? 'destructive' : 'neutral' }
						loadingMode="replace"
						loading={ remove.isPending }
						onClick={ () => remove.mutate() }
					>
						{ deletes ? __( 'Delete site' ) : __( 'Remove' ) }
					</Button>
				</DialogFooter>
			</DialogContent>
		</AlertDialog>
	);
}

export function LiveSiteMenuItems( {
	actions,
	showNewChat = false,
	sectionMenu,
}: {
	showNewChat?: boolean;
	sectionMenu?: ReactNode;
	actions: ReturnType< typeof useLiveSiteActions >;
} ) {
	const busy = useIsSiteBusy( actions.site );
	const deleteBlocked = useDeleteBlockedReason( [ actions.site ], busy );
	return (
		<div className={ styles.items }>
			{ showNewChat && canStartSiteChat( actions.site ) && (
				<SiteNewChatMenuItem newChat={ actions.newChat } />
			) }
			{ actions.knowledge && (
				<Menu.Item onClick={ actions.knowledge }>
					<BookOpenIcon />
					{ __( 'Knowledge' ) }
				</Menu.Item>
			) }
			<Menu.Item onClick={ actions.openSite }>
				<ExternalLinkIcon />
				{ __( 'Open in Browser' ) }
			</Menu.Item>
			{ actions.manageOnWpcom && (
				<Menu.Item onClick={ actions.manageOnWpcom }>
					<ExternalLinkIcon />
					{ __( 'Open Dashboard' ) }
				</Menu.Item>
			) }
			{ ! actions.site.liveRemote?.site.preview && (
				<CopyLinkMenuItem url={ actions.url } showCopyNotice />
			) }
			{ actions.invite && (
				<Menu.Item onClick={ actions.invite }>
					<UsersIcon />
					{ __( 'Invite people' ) }
				</Menu.Item>
			) }
			<Menu.Separator />
			<SitePinMenuItem pinned={ actions.pinned } togglePin={ actions.togglePin } />
			{ sectionMenu }
			<Menu.Item onClick={ actions.rename }>
				<PencilIcon />
				{ __( 'Rename' ) }
				<Menu.Shortcut>{ displayShortcut.primaryAlt( 'r' ) }</Menu.Shortcut>
			</Menu.Item>
			{ ( actions.remove || actions.delete ) && <Menu.Separator /> }
			{ actions.remove && (
				<Menu.Item onClick={ actions.remove }>
					<TrashIcon />
					{ __( 'Remove' ) }
				</Menu.Item>
			) }
			{ actions.delete && (
				<Menu.Item destructive disabled={ !! deleteBlocked } onClick={ actions.delete }>
					<TrashIcon />
					{ __( 'Delete' ) }
				</Menu.Item>
			) }
		</div>
	);
}

// The header's menu for a live site, in place of a local site's.
export function LiveSiteMenu( { site }: { site: SiteDetails } ) {
	const actions = useLiveSiteActions( site );
	const { sectionMenu, sectionDialog } = useSiteSectionMenu( site.id, actions.pinned );
	const name = getRemoteSiteName( site );
	const SiteIcon = siteIcons[ getSiteType( site.liveRemote?.site ) ];
	const liveLabel = getEnvironmentLabel( site.liveRemote?.site ) ?? __( 'Live site' );
	return (
		<>
			<Menu.Root key={ site.id } modal={ false }>
				<Menu.Trigger
					render={
						<ToolbarButton
							aria-label={ sprintf(
								/* translators: %s: The site's name or domain. */
								__( 'Site menu for %s' ),
								name
							) }
							aria-description={ liveLabel }
							className={ styles.trigger }
							{ ...actions.shortcuts }
							data-item-shortcuts-active="site"
						/>
					}
				>
					<SiteIcon data-icon="inline-start" />
					<span className={ styles.liveSiteName }>{ name }</span>
					<ChevronDownIcon data-icon="inline-end" data-dropdown-indicator />
				</Menu.Trigger>
				<Menu.Popup aria-label={ name } aria-description={ liveLabel } { ...actions.shortcuts }>
					<LiveSiteMenuItems actions={ actions } showNewChat sectionMenu={ sectionMenu } />
				</Menu.Popup>
			</Menu.Root>
			{ sectionDialog }
			{ actions.inviteDialog }
			{ actions.renameDialog }
			{ actions.removeDialog }
		</>
	);
}
