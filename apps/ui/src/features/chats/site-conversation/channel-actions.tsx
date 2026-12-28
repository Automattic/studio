import { Menu, SidebarIconButton, ToolbarButton } from '@studio/ds';
import { EllipsisVerticalIcon, TrashIcon } from '@studio/ds/icons';
import { useRouter } from '@tanstack/react-router';
import { __, sprintf } from '@wordpress/i18n';
import { useRef, useState } from 'react';
import { errorMessage, toast } from '@/data/app-messages';
import { useForgetSidebarChats } from '@/data/queries/use-sidebar-pins';
import {
	useChannelDeletionSupport,
	useCheckChannelAccess,
	useDeleteChannel,
} from '@/data/queries/use-site-conversations';
import { clearComposerDraft, pendingComposerDraftSlot } from '@/features/composer';
import { ConfirmDialog } from '@/features/dialogs';
import { ChannelDialog } from './channel-dialog';
import type { SiteDetails } from '@/data/core';
import type { SiteChannel } from '@studio/providers';

export function ChannelActions( {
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
	const request = useRef( 0 );
	const [ editing, setEditing ] = useState( false );
	const [ deleting, setDeleting ] = useState( false );
	const remove = useDeleteChannel( site, channel );
	const router = useRouter();
	const forgetChats = useForgetSidebarChats();
	const [ access, setAccess ] = useState< 'checking' | 'allowed' | 'denied' | 'error' >(
		'checking'
	);
	const supportsDeletion = useChannelDeletionSupport( site, access === 'allowed' );
	const label = sidebar
		? sprintf(
				/* translators: %s: channel name. */
				__( 'Channel actions for %s' ),
				channel.name || __( 'Untitled channel' )
		  )
		: __( 'Channel actions' );
	return (
		<>
			<Menu.Root
				modal={ false }
				onOpenChange={ ( open ) => {
					const current = ++request.current;
					if ( ! open ) return;
					setAccess( 'checking' );
					void check( site, channel ).then(
						( allowed ) => {
							if ( current === request.current ) setAccess( allowed ? 'allowed' : 'denied' );
						},
						() => {
							if ( current === request.current ) setAccess( 'error' );
						}
					);
				} }
			>
				<Menu.Trigger
					ref={ trigger }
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
					{ access === 'allowed' ? (
						<>
							<Menu.Item onClick={ () => setEditing( true ) }>
								{ __( 'Channel settings' ) }
							</Menu.Item>
							{ supportsDeletion && (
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
						</>
					) : (
						<Menu.Item disabled>
							{ access === 'checking'
								? __( 'Checking access…' )
								: access === 'error'
								? __( 'Couldn’t check access' )
								: __( 'No channel actions available' ) }
						</Menu.Item>
					) }
				</Menu.Popup>
			</Menu.Root>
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
					onConfirm={ () =>
						remove.remove( async ( ids ) => {
							const match = router.matchRoute(
								{ to: '/sites/$siteId/conversations/$conversationId' },
								{ pending: router.state.status === 'pending' }
							);
							if ( match && match.siteId === site.id && ids.has( match.conversationId ) ) {
								await router.navigate( {
									to: '/sites/$siteId',
									params: { siteId: site.id },
									replace: true,
								} );
							}
							for ( const id of ids ) {
								const key = `site-conversation:${ site.id }/${ id }`;
								clearComposerDraft( key );
								const draft = pendingComposerDraftSlot.getSnapshot();
								if ( draft?.draftKey === key ) pendingComposerDraftSlot.clear( draft );
							}
							forgetChats( site.id, ids );
						} )
					}
				/>
			) }
			{ editing && (
				<ChannelDialog
					sites={ [ site ] }
					channel={ channel }
					returnFocus={ trigger }
					onClose={ () => setEditing( false ) }
				/>
			) }
		</>
	);
}
