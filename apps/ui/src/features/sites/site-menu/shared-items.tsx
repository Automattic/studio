import { Menu } from '@studio/ds';
import {
	ChatIcon,
	ChatOffIcon,
	PinIcon,
	SquarePenIcon,
	UnpinIcon,
	WordPressIcon,
} from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { displayShortcut } from '@wordpress/keycodes';
import { useContext } from 'react';
import { PanelCommandContext } from '@/data/use-panel-command';

export function SiteChatMenuItems( { siteId, newChat }: { siteId: string; newChat?: () => void } ) {
	const panel = useContext( PanelCommandContext );
	const chatPanel = panel?.siteId === siteId ? panel : undefined;
	if ( ! newChat ) return null;
	return (
		<>
			<Menu.Item onClick={ newChat }>
				<SquarePenIcon />
				{ __( 'New chat' ) }
			</Menu.Item>
			{ chatPanel?.toggleChat && (
				<Menu.Item onClick={ chatPanel.toggleChat }>
					{ chatPanel.chatHidden ? <ChatIcon /> : <ChatOffIcon /> }
					{ chatPanel.chatHidden ? __( 'Show chat' ) : __( 'Hide chat' ) }
				</Menu.Item>
			) }
			<Menu.Separator />
		</>
	);
}

export function SiteAdminMenuItem( { open, disabled }: { open: () => void; disabled?: boolean } ) {
	return (
		<Menu.Item disabled={ disabled } onClick={ open }>
			<WordPressIcon />
			{ __( 'Open Admin' ) }
		</Menu.Item>
	);
}

export function SitePinMenuItem( {
	pinned,
	togglePin,
}: {
	pinned: boolean;
	togglePin: () => void;
} ) {
	return (
		<Menu.Item onClick={ togglePin }>
			{ pinned ? <UnpinIcon /> : <PinIcon /> }
			{ pinned ? __( 'Unpin' ) : __( 'Pin' ) }
			<Menu.Shortcut>{ displayShortcut.primaryAlt( 'p' ) }</Menu.Shortcut>
		</Menu.Item>
	);
}
