import { getErrorMessage } from '@studio/common/lib/error-formatting';
import { Menu, SidebarIconButton, Spinner, ToolbarButton } from '@studio/ds';
import { EllipsisVerticalIcon, PencilIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { useRef, useState } from 'react';
import { errorMessage, knownErrorDescription, toast } from '@/data/app-messages';
import {
	useCheckThreadMembership,
	useLeaveThread,
	useRenameThread,
	useSetThreadJoined,
} from '@/data/queries/use-site-conversations';
import { ConfirmDialog, RenameDialog } from '@/features/dialogs';
import { useForgetSiteChats } from './use-forget-site-chats';
import { useLazyActionsMenu } from './use-lazy-actions-menu';
import type { SiteConversationSummary, SiteDetails } from '@/data/core';

export function ThreadActions( {
	site,
	channelId,
	thread,
	joined,
	sidebar = false,
	standalone = false,
	viewer,
}: {
	site: SiteDetails;
	channelId: string;
	thread: SiteConversationSummary;
	joined: boolean;
	sidebar?: boolean;
	standalone?: boolean;
	viewer?: string | null;
} ) {
	const trigger = useRef< HTMLButtonElement >( null );
	const [ leaving, setLeaving ] = useState< string >();
	const [ renaming, setRenaming ] = useState( false );
	const rename = useRenameThread( site, thread.id, channelId );
	const check = useCheckThreadMembership( site, thread.id );
	const {
		access,
		checking,
		menu,
		trigger: triggerProps,
	} = useLazyActionsMenu( check, thread.access && { legacy: false, viewer: thread.access.viewer } );
	const leave = useLeaveThread( site, thread.id, channelId );
	const forgetChats = useForgetSiteChats( site.id );
	const { pending, change } = useSetThreadJoined( site, channelId, thread );
	const update = ( join: boolean ) => {
		void change( join ).catch( ( error ) =>
			toast.error( join ? __( 'Couldn’t join the thread' ) : __( 'Couldn’t leave the thread' ), {
				description: errorMessage( error ),
			} )
		);
	};
	const label = sidebar
		? sprintf(
				/* translators: %s: thread name. */
				__( 'Thread actions for %s' ),
				thread.title || __( 'Untitled thread' )
		  )
		: __( 'Thread actions' );
	const join = ! joined && ! sidebar && ! standalone && (
		<ToolbarButton loading={ pending } onClick={ () => update( true ) }>
			{ __( 'Join' ) }
		</ToolbarButton>
	);
	if ( ! joined && ! standalone && ! viewer?.startsWith( 'user:' ) ) return join || null;
	return (
		<>
			{ join }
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
					<Menu.Item onClick={ () => setRenaming( true ) }>
						<PencilIcon />
						{ __( 'Rename' ) }
					</Menu.Item>
					<Menu.Item
						disabled={ ! access || ( ! access.viewer && ! joined ) || pending || leave.isPending }
						onClick={ () => {
							if ( ! access ) return;
							if ( access.viewer ) setLeaving( access.viewer );
							else if ( joined ) update( false );
						} }
					>
						{ checking && <Spinner /> }
						<span role="status">
							{ checking
								? __( 'Checking access…' )
								: ! access
								? __( 'Couldn’t check access' )
								: access.viewer || ( joined && access.legacy )
								? __( 'Leave thread' )
								: joined
								? __( 'Unfollow thread' )
								: __( 'No thread actions available' ) }
						</span>
					</Menu.Item>
				</Menu.Popup>
			</Menu.Root>
			<RenameDialog
				open={ renaming }
				onClose={ () => setRenaming( false ) }
				title={ __( 'Rename thread' ) }
				name={ thread.title ?? '' }
				inputLabel={ __( 'Thread name' ) }
				failure={ __( 'Couldn’t rename thread' ) }
				returnFocus={ trigger }
				describeError={ ( error ) => knownErrorDescription( error ) ?? getErrorMessage( error ) }
				onSave={ rename }
			/>
			{ leaving && (
				<ConfirmDialog
					open
					title={ sprintf(
						/* translators: %s: thread name. */ __( 'Leave %s?' ),
						thread.title || __( 'Untitled thread' )
					) }
					description={ __(
						'You’ll be removed as a member, but you can still read the thread if you have access through its channel.'
					) }
					confirmLabel={ __( 'Leave' ) }
					returnFocus={ trigger }
					onClose={ () => setLeaving( undefined ) }
					onBackgroundError={ ( error ) =>
						toast.error( __( 'Couldn’t leave the thread' ), { description: errorMessage( error ) } )
					}
					onConfirm={ () => leave.mutateAsync( { viewer: leaving, beforeCleanup: forgetChats } ) }
				/>
			) }
		</>
	);
}
