import { Menu, SidebarIconButton, ToolbarButton } from '@studio/ds';
import { EllipsisVerticalIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { errorMessage, toast } from '@/data/app-messages';
import { useSetThreadJoined } from '@/data/queries/use-site-conversations';
import type { SiteConversationSummary, SiteDetails } from '@/data/core';

export function ThreadActions( {
	site,
	channelId,
	thread,
	joined,
	sidebar = false,
}: {
	site: SiteDetails;
	channelId: string;
	thread: SiteConversationSummary;
	joined: boolean;
	sidebar?: boolean;
} ) {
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
	if ( ! joined ) {
		return sidebar ? null : (
			<ToolbarButton loading={ pending } onClick={ () => update( true ) }>
				{ __( 'Join' ) }
			</ToolbarButton>
		);
	}
	return (
		<Menu.Root modal={ false }>
			<Menu.Trigger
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
				<Menu.Item disabled={ pending } onClick={ () => update( false ) }>
					{ __( 'Leave thread' ) }
				</Menu.Item>
			</Menu.Popup>
		</Menu.Root>
	);
}
