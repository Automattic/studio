import { getLocalizedLink } from '@studio/common/lib/docs-links';
import { Menu } from '@studio/ds';
import {
	BookOpenIcon,
	MessageSquareTextIcon,
	CircleHelpIcon,
	KeyboardIcon,
} from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { ariaKeyShortcut, displayShortcut } from '@wordpress/keycodes';
import { useConnector } from '@/data/core';
import { useUserLocale } from '@/data/queries/use-user-locale';
import { useOpenFeedback } from '@/data/use-open-feedback';
import { KEYBOARD_SETTINGS_SHORTCUT_KEY, useOpenSettings } from '@/data/use-open-settings';

export function SupportMenu() {
	const connector = useConnector();
	const locale = useUserLocale();
	const openSettings = useOpenSettings();
	const openFeedback = useOpenFeedback();

	return (
		<Menu.SubmenuRoot>
			<Menu.SubmenuTrigger>
				<BookOpenIcon />
				{ __( 'Support' ) }
			</Menu.SubmenuTrigger>
			<Menu.SubmenuPopup>
				<Menu.Item
					onClick={ () =>
						void connector.openExternalUrl( getLocalizedLink( locale, 'docsStudio' ) )
					}
				>
					<CircleHelpIcon />
					{ __( 'Docs' ) }
				</Menu.Item>
				<Menu.Item
					aria-keyshortcuts={ ariaKeyShortcut.primary( KEYBOARD_SETTINGS_SHORTCUT_KEY ) }
					onClick={ () => openSettings( 'keyboard' ) }
				>
					<KeyboardIcon />
					{ __( 'Keyboard shortcuts' ) }
					<Menu.Shortcut>
						{ displayShortcut.primary( KEYBOARD_SETTINGS_SHORTCUT_KEY ) }
					</Menu.Shortcut>
				</Menu.Item>
				{ openFeedback && (
					<Menu.Item onClick={ openFeedback }>
						<MessageSquareTextIcon />
						{ __( 'Send feedback' ) }
					</Menu.Item>
				) }
			</Menu.SubmenuPopup>
		</Menu.SubmenuRoot>
	);
}
