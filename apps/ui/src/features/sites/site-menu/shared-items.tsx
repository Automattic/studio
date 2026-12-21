import { Menu } from '@studio/ds';
import { PinIcon, SquarePenIcon, UnpinIcon, WordPressIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { displayShortcut } from '@wordpress/keycodes';

export function SiteNewChatMenuItem( { newChat }: { newChat: () => void } ) {
	return (
		<>
			<Menu.Item onClick={ newChat }>
				<SquarePenIcon />
				{ __( 'New chat' ) }
			</Menu.Item>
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
