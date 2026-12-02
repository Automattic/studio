import { IconButton, Menu } from '@studio/ds';
import { ChatIcon, EllipsisVerticalIcon, GlobeIcon, PlusIcon, SortIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { useContext } from 'react';
import { SiteSectionContext } from './custom-sections';
import styles from './style.module.css';
import type { useSidebarPreferences } from '@/data/queries/use-sidebar-pins';
import type { ReactNode } from 'react';

type Preferences = ReturnType< typeof useSidebarPreferences >;

function SortMenu( {
	label,
	children,
	icon = <SortIcon />,
}: {
	label: string;
	children: ReactNode;
	icon?: ReactNode;
} ) {
	return (
		<Menu.Root>
			<Menu.Trigger
				render={
					<IconButton
						variant="muted-ghost"
						icon={ icon }
						label={ label }
						className={ styles.groupHoverAction }
					/>
				}
			/>
			<Menu.Popup side="bottom" align="start">
				{ children }
			</Menu.Popup>
		</Menu.Root>
	);
}

export function PinnedSortMenu( { pinnedSort, save }: Pick< Preferences, 'pinnedSort' | 'save' > ) {
	return (
		<SortMenu label={ __( 'Sort by' ) }>
			<Menu.RadioGroup
				aria-label={ __( 'Sort pinned items by' ) }
				value={ pinnedSort }
				onValueChange={ ( sidebarPinnedSort ) => save( { sidebarPinnedSort } ) }
			>
				<Menu.RadioItem value="type">{ __( 'Type' ) }</Menu.RadioItem>
				<Menu.RadioItem value="manual">{ __( 'Manual order' ) }</Menu.RadioItem>
			</Menu.RadioGroup>
		</SortMenu>
	);
}

// Without `sortSites`, as for the remote sites of live mode, which can't be reordered or stopped,
// only the chats are sorted.
export function SitesSortMenu( {
	siteSort,
	chatSort,
	save,
	sortSites = true,
}: Pick< Preferences, 'siteSort' | 'chatSort' | 'save' > & { sortSites?: boolean } ) {
	const context = useContext( SiteSectionContext );
	const chatSortGroup = (
		<Menu.RadioGroup
			aria-label={ __( 'Sort chats by' ) }
			value={ chatSort }
			onValueChange={ ( sidebarChatSort ) => save( { sidebarChatSort } ) }
		>
			<Menu.RadioItem value="updated">{ __( 'Last updated' ) }</Menu.RadioItem>
			<Menu.RadioItem value="manual">{ __( 'Manual order' ) }</Menu.RadioItem>
		</Menu.RadioGroup>
	);
	if ( ! sortSites ) {
		return <SortMenu label={ __( 'Sort chats by' ) }>{ chatSortGroup }</SortMenu>;
	}
	return (
		<SortMenu
			label={ context ? __( 'Options for Sites' ) : __( 'Sort by' ) }
			icon={ context ? <EllipsisVerticalIcon /> : undefined }
		>
			<Menu.SubmenuRoot>
				<Menu.SubmenuTrigger>
					<GlobeIcon />
					{ __( 'Sort sites by' ) }
				</Menu.SubmenuTrigger>
				<Menu.SubmenuPopup>
					<Menu.RadioGroup
						aria-label={ __( 'Sort sites by' ) }
						value={ siteSort }
						onValueChange={ ( sidebarSiteSort ) => save( { sidebarSiteSort } ) }
					>
						<Menu.RadioItem value="status">{ __( 'Status' ) }</Menu.RadioItem>
						<Menu.RadioItem value="manual">{ __( 'Manual order' ) }</Menu.RadioItem>
					</Menu.RadioGroup>
				</Menu.SubmenuPopup>
			</Menu.SubmenuRoot>
			<Menu.SubmenuRoot>
				<Menu.SubmenuTrigger>
					<ChatIcon />
					{ __( 'Sort chats by' ) }
				</Menu.SubmenuTrigger>
				<Menu.SubmenuPopup>{ chatSortGroup }</Menu.SubmenuPopup>
			</Menu.SubmenuRoot>
			{ context && (
				<>
					<Menu.Separator />
					<Menu.Item onClick={ () => context.create() }>
						<PlusIcon />
						{ __( 'New section' ) }
					</Menu.Item>
				</>
			) }
		</SortMenu>
	);
}
