import { Menu, SidebarIconButton, ToolbarButton } from '@studio/ds';
import { EllipsisVerticalIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { useRef, useState } from 'react';
import { useCheckChannelAccess } from '@/data/queries/use-site-conversations';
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
	const [ access, setAccess ] = useState< 'checking' | 'allowed' | 'denied' | 'error' >(
		'checking'
	);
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
						<Menu.Item onClick={ () => setEditing( true ) }>{ __( 'Channel settings' ) }</Menu.Item>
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
