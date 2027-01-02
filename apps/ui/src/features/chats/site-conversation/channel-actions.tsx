import { Menu, SidebarIconButton, Spinner, ToolbarButton } from '@studio/ds';
import { EllipsisVerticalIcon, TrashIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { useRef, useState } from 'react';
import { useSessionsBusy } from '@/data/agent-runs/use-agent-run';
import { useConnector } from '@/data/core';
import { errorMessage, toast } from '@/data/app-messages';
import { useCheckChannelAccess, useRemoveChannel } from '@/data/queries/use-site-conversations';
import { ConfirmDialog } from '@/features/dialogs';
import { ChannelDialog } from './channel-dialog';
import { LiveChannelBots, LocalChannelBots } from './channel-bots';
import { useForgetSiteChats } from './use-forget-site-chats';
import { useLazyActionsMenu } from './use-lazy-actions-menu';
import type { SiteDetails } from '@/data/core';
import type { SiteChannel } from '@studio/providers';

export function ChannelActions(
	props:
		| Parameters< typeof LiveChannelActions >[ 0 ]
		| {
				local: Parameters< typeof LocalChannelActions >[ 0 ];
		  }
) {
	return 'local' in props ? (
		<LocalChannelActions { ...props.local } />
	) : (
		<LiveChannelActions { ...props } />
	);
}

function LocalChannelActions(
	props: {
		name: string;
		newThread: () => Promise< void >;
	} & (
		| {
				id: string;
				rename: ( name: string ) => Promise< void >;
				remove: () => Promise< void >;
				sessionIds: string[];
		  }
		| { general: true; site?: SiteDetails }
	)
) {
	const { name, newThread } = props;
	const custom = 'id' in props ? props : undefined;
	const busy = useSessionsBusy( custom?.sessionIds ?? [] );
	const trigger = useRef< HTMLButtonElement >( null );
	const [ action, setAction ] = useState< 'bots' | 'rename' | 'delete' >();
	const connector = useConnector();
	return (
		<>
			<Menu.Root modal={ false }>
				<Menu.Trigger
					ref={ trigger }
					render={
						<SidebarIconButton
							icon={ <EllipsisVerticalIcon /> }
							label={ sprintf( __( 'Channel actions for %s' ), name ) }
						/>
					}
				/>
				<Menu.Popup align="end">
					<Menu.Item
						onClick={ () =>
							void newThread().catch( ( error ) =>
								toast.error( __( 'Couldn’t open the thread' ), {
									description: errorMessage( error ),
								} )
							)
						}
					>
						{ __( 'New thread' ) }
					</Menu.Item>
					{ connector.getOrganizationChatMembers && (
						<Menu.Item onClick={ () => setAction( 'bots' ) }>
							{ __( 'Bots in this channel' ) }
						</Menu.Item>
					) }
					{ custom && (
						<>
							<Menu.Item onClick={ () => setAction( 'rename' ) }>
								{ __( 'Rename channel' ) }
							</Menu.Item>
							<Menu.Separator />
							<Menu.Item destructive disabled={ busy } onClick={ () => setAction( 'delete' ) }>
								<TrashIcon />
								{ __( 'Delete channel' ) }
							</Menu.Item>
						</>
					) }
				</Menu.Popup>
			</Menu.Root>
			{ action === 'bots' && (
				<LocalChannelBots
					{ ...( 'id' in props ? { id: props.id } : { general: true as const, site: props.site } ) }
					name={ name }
					returnFocus={ trigger }
					onClose={ () => setAction( undefined ) }
				/>
			) }
			{ action === 'rename' && custom && (
				<ChannelDialog
					local={ { name, save: custom.rename } }
					returnFocus={ trigger }
					onClose={ () => setAction( undefined ) }
				/>
			) }
			{ action === 'delete' && custom && (
				<ConfirmDialog
					open
					title={ sprintf( __( 'Delete %s?' ), name ) }
					description={ __(
						'The channel’s main chat and threads will move to the archive, where you can still read them. Its automations will be deleted.'
					) }
					confirmLabel={ __( 'Delete' ) }
					returnFocus={ trigger }
					onClose={ () => setAction( undefined ) }
					onBackgroundError={ ( error ) =>
						toast.error( __( 'Couldn’t delete the channel' ), {
							description: errorMessage( error ),
						} )
					}
					onConfirm={ custom.remove }
				/>
			) }
		</>
	);
}

function LiveChannelActions( {
	site,
	channel,
	sidebar = false,
}: {
	site: SiteDetails;
	channel: SiteChannel;
	sidebar?: boolean;
} ) {
	const check = useCheckChannelAccess();
	const trigger = useRef< HTMLButtonElement >( null );
	const [ editing, setEditing ] = useState( false );
	const [ botsOpen, setBotsOpen ] = useState( false );
	const [ deleting, setDeleting ] = useState( false );
	const remove = useRemoveChannel( site, channel );
	const forgetChats = useForgetSiteChats( site.id );
	const [ leaving, setLeaving ] = useState< string >();
	const {
		access,
		checking,
		menu,
		trigger: triggerProps,
	} = useLazyActionsMenu( () => check( site, channel ), channel.access );
	const viewer = access?.viewer;
	const label = sidebar
		? sprintf(
				/* translators: %s: channel name. */
				__( 'Channel actions for %s' ),
				channel.name || __( 'Untitled channel' )
		  )
		: __( 'Channel actions' );
	return (
		<>
			<Menu.Root modal={ false } { ...menu }>
				<Menu.Trigger
					ref={ trigger }
					{ ...triggerProps }
					render={
						sidebar ? (
							<SidebarIconButton icon={ <EllipsisVerticalIcon /> } label={ label } />
						) : (
							<ToolbarButton aria-label={ label }>
								<EllipsisVerticalIcon />
							</ToolbarButton>
						)
					}
				/>
				<Menu.Popup align="end">
					{ access?.canUpdate && (
						<Menu.Item onClick={ () => setEditing( true ) }>{ __( 'Channel settings' ) }</Menu.Item>
					) }
					<Menu.Item onClick={ () => setBotsOpen( true ) }>
						{ __( 'Bots in this channel' ) }
					</Menu.Item>
					{ viewer && (
						<Menu.Item disabled={ remove.pending } onClick={ () => setLeaving( viewer ) }>
							{ __( 'Leave channel' ) }
						</Menu.Item>
					) }
					{ access?.canDelete && (
						<>
							<Menu.Separator />
							<Menu.Item
								destructive
								disabled={ remove.pending }
								onClick={ () => setDeleting( true ) }
							>
								<TrashIcon />
								{ __( 'Delete channel' ) }
							</Menu.Item>
						</>
					) }
					{ ! access && (
						<Menu.Item disabled>
							{ checking && <Spinner /> }
							<span role="status">
								{ checking ? __( 'Checking access…' ) : __( 'Couldn’t check access' ) }
							</span>
						</Menu.Item>
					) }
				</Menu.Popup>
			</Menu.Root>
			{ leaving && (
				<ConfirmDialog
					open
					title={ sprintf(
						/* translators: %s: channel name. */ __( 'Leave %s?' ),
						channel.name || __( 'Untitled channel' )
					) }
					description={
						channel.visibility === 'members'
							? __(
									"You won't see this channel or its threads anymore. Someone in it can add you back."
							  )
							: __(
									'You’ll be removed as a member, but you can still read any chats that are open to everyone on the site.'
							  )
					}
					confirmLabel={ __( 'Leave' ) }
					returnFocus={ trigger }
					onClose={ () => setLeaving( undefined ) }
					onBackgroundError={ ( error ) =>
						toast.error( __( 'Couldn’t leave the channel' ), {
							description: errorMessage( error ),
						} )
					}
					onConfirm={ () => remove.remove( forgetChats, leaving ) }
				/>
			) }
			{ deleting && (
				<ConfirmDialog
					open
					title={ sprintf(
						/* translators: %s: channel name. */ __( 'Delete %s?' ),
						channel.name || __( 'Untitled channel' )
					) }
					description={ __(
						'This deletes the channel, its threads, and its messages for everyone. This can’t be undone.'
					) }
					confirmLabel={ __( 'Delete' ) }
					returnFocus={ trigger }
					onClose={ () => setDeleting( false ) }
					onBackgroundError={ ( error ) =>
						toast.error( __( 'Couldn’t delete the channel' ), {
							description: errorMessage( error ),
						} )
					}
					onConfirm={ () => remove.remove( forgetChats ) }
				/>
			) }
			{ botsOpen && (
				<LiveChannelBots
					site={ site }
					channel={ channel }
					canUpdate={ access?.canUpdate === true }
					returnFocus={ trigger }
					onClose={ () => setBotsOpen( false ) }
				/>
			) }
			{ editing && (
				<ChannelDialog
					site={ site }
					channel={ channel }
					returnFocus={ trigger }
					onClose={ () => setEditing( false ) }
				/>
			) }
		</>
	);
}
