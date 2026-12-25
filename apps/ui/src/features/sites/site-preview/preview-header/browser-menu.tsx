import { Menu, IconButton, Tooltip, TooltipContent, TooltipTrigger } from '@studio/ds';
import { EllipsisVerticalIcon, PinIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { useId } from 'react';
import styles from './style.module.css';
import type { PreviewColorScheme } from '../preview-surface/webview';
import type { AnnotateButton } from './annotate-button';
import type { ComponentProps, Ref } from 'react';
import type { useFrontendAdminBar } from '@/data/queries/use-frontend-admin-bar';
import type { PreviewToolbarAction } from '@studio/common/lib/user-settings/preferences';

export interface PreviewBrowserActions {
	colorScheme: PreviewColorScheme;
	onColorSchemeChange: ( value: PreviewColorScheme ) => void;
	onOpenDevTools: () => void;
	onClearBrowsingData: () => void;
	clearing: boolean;
}

export interface PreviewResponsiveActions {
	active: boolean;
	disabled: boolean;
	onClick: () => void;
}

export interface PreviewScreenshotActions {
	disabled: boolean;
	disabledReason?: string;
	capturing: boolean;
	onClick: () => void;
}

export interface BrowserMenuItemsProps {
	actions?: PreviewBrowserActions;
	adminBar?: ReturnType< typeof useFrontendAdminBar >;
	responsive?: PreviewResponsiveActions;
	screenshot?: PreviewScreenshotActions;
	disabled?: boolean;
	annotation?: ComponentProps< typeof AnnotateButton >;
}

type BrowserMenuShortcut = {
	label: string;
	pinned: boolean;
	onPinnedChange?: ( pinned: boolean ) => void;
};

export type BrowserMenuShortcuts = Partial< Record< PreviewToolbarAction, BrowserMenuShortcut > >;

function ShortcutMenuItem( {
	shortcut,
	pinDisabled,
	children,
	...itemProps
}: ComponentProps< typeof Menu.Item > & {
	shortcut?: BrowserMenuShortcut;
	pinDisabled: boolean;
} ) {
	const action = (
		<Menu.Item
			{ ...itemProps }
			className={ shortcut?.onPinnedChange ? styles.shortcutMenuAction : undefined }
		>
			{ children }
		</Menu.Item>
	);
	if ( ! shortcut?.onPinnedChange ) return action;

	const pinLabel = sprintf(
		shortcut.pinned ? __( 'Unpin %s from toolbar' ) : __( 'Pin %s to toolbar' ),
		shortcut.label
	);
	return (
		<Menu.Group className={ styles.shortcutMenuRow }>
			{ action }
			<Tooltip>
				<TooltipTrigger
					render={
						<Menu.CheckboxItem
							className={ styles.shortcutMenuPin }
							label={ pinLabel }
							aria-label={ pinLabel }
							checked={ shortcut.pinned }
							onCheckedChange={ shortcut.onPinnedChange }
							showIndicator={ false }
							closeOnClick={ false }
							disabled={ pinDisabled }
						/>
					}
				>
					<PinIcon data-icon="inline-end" fill={ shortcut.pinned ? 'currentColor' : 'none' } />
				</TooltipTrigger>
				<TooltipContent>{ pinLabel }</TooltipContent>
			</Tooltip>
		</Menu.Group>
	);
}

type BrowserMenuOptions = {
	shortcuts: BrowserMenuShortcuts;
	pinDisabled: boolean;
};

function BrowserMenuItems( {
	actions,
	adminBar,
	responsive,
	screenshot,
	disabled,
	annotation,
	shortcuts,
	pinDisabled,
}: BrowserMenuItemsProps & BrowserMenuOptions ) {
	const colorSchemeNoteId = useId();
	return (
		<>
			{ annotation ? (
				<ShortcutMenuItem
					shortcut={ shortcuts.annotate }
					pinDisabled={ pinDisabled }
					disabled={ disabled || annotation.disabled }
					onClick={ annotation.onClick }
					aria-description={ annotation.disabledReason }
				>
					{ annotation.active ? __( 'Stop annotating' ) : __( 'Annotate' ) }
				</ShortcutMenuItem>
			) : null }
			{ adminBar ? (
				<ShortcutMenuItem
					shortcut={ shortcuts[ 'admin-bar' ] }
					pinDisabled={ pinDisabled }
					disabled={ disabled || adminBar.disabled }
					onClick={ () => adminBar.onChange( adminBar.value === 'show' ? 'hide' : 'show' ) }
				>
					{ adminBar.value === 'show' ? __( 'Hide admin bar' ) : __( 'Show admin bar' ) }
				</ShortcutMenuItem>
			) : null }
			{ responsive ? (
				<ShortcutMenuItem
					shortcut={ shortcuts[ 'device-toolbar' ] }
					pinDisabled={ pinDisabled }
					disabled={ disabled || responsive.disabled }
					onClick={ responsive.onClick }
				>
					{ responsive.active ? __( 'Hide device toolbar' ) : __( 'Show device toolbar' ) }
				</ShortcutMenuItem>
			) : null }
			{ screenshot ? (
				<ShortcutMenuItem
					shortcut={ shortcuts.screenshot }
					pinDisabled={ pinDisabled }
					disabled={ disabled || screenshot.disabled || screenshot.capturing }
					aria-description={ screenshot.disabledReason }
					aria-busy={ screenshot.capturing || undefined }
					onClick={ screenshot.onClick }
				>
					{ screenshot.capturing ? __( 'Taking screenshot…' ) : __( 'Take screenshot' ) }
				</ShortcutMenuItem>
			) : null }
			{ actions ? (
				<>
					<ShortcutMenuItem
						shortcut={ shortcuts[ 'developer-tools' ] }
						pinDisabled={ pinDisabled }
						disabled={ disabled }
						onClick={ actions.onOpenDevTools }
					>
						{ __( 'Developer tools' ) }
					</ShortcutMenuItem>
					<Menu.Separator />
					<Menu.SubmenuRoot>
						<Menu.SubmenuTrigger disabled={ disabled }>
							{ __( 'Site color scheme' ) }
						</Menu.SubmenuTrigger>
						<Menu.SubmenuPopup>
							<Menu.RadioGroup
								aria-label={ __( 'Site color scheme' ) }
								aria-describedby={ colorSchemeNoteId }
								value={ actions.colorScheme }
								onValueChange={ ( value ) =>
									actions.onColorSchemeChange( value as PreviewColorScheme )
								}
							>
								{ /* Follows the app's Interface theme, which can differ from the computer's. */ }
								<Menu.RadioItem value="system">{ __( 'Match WordPress Studio' ) }</Menu.RadioItem>
								<Menu.RadioItem value="light">{ __( 'Light' ) }</Menu.RadioItem>
								<Menu.RadioItem value="dark">{ __( 'Dark' ) }</Menu.RadioItem>
							</Menu.RadioGroup>
							<Menu.Separator />
							<p id={ colorSchemeNoteId } className={ styles.colorSchemeNote }>
								{ __( 'Shows the site in light or dark mode, if the site supports it.' ) }
							</p>
						</Menu.SubmenuPopup>
					</Menu.SubmenuRoot>
					<Menu.Item
						disabled={ disabled || actions.clearing }
						onClick={ actions.onClearBrowsingData }
					>
						{ __( 'Clear browsing data' ) }
					</Menu.Item>
				</>
			) : null }
		</>
	);
}

export function BrowserMenu( {
	onClose,
	triggerRef,
	...props
}: BrowserMenuItemsProps &
	BrowserMenuOptions & {
		onClose: () => void;
		triggerRef: Ref< HTMLButtonElement >;
	} ) {
	return (
		<Menu.Root
			onOpenChange={ ( open ) => {
				if ( open ) props.adminBar?.onRead();
				else onClose();
			} }
		>
			<Menu.Trigger
				render={
					<IconButton
						ref={ triggerRef }
						data-preview-browser-options
						label={ __( 'Browser options' ) }
						icon={ <EllipsisVerticalIcon /> }
						tooltipSide={ props.responsive?.active ? 'top' : 'bottom' }
					/>
				}
			/>
			<Menu.Popup side="bottom" align="end">
				<BrowserMenuItems { ...props } />
			</Menu.Popup>
		</Menu.Root>
	);
}
