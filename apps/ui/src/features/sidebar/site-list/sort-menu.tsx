import { SidebarIconButton, Menu } from '@studio/ds';
import { ChatIcon, FilterIcon, GlobeIcon, PinIcon, PlusIcon, SortIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import type { SiteFilter } from '@/data/use-sidebar-view';
import { getSiteFilterLabel, SiteFilterMenu } from './site-filters';
import { useContext } from 'react';
import { SiteSectionContext } from '@/features/sites';
import styles from './style.module.css';
import type { useSidebarPreferences } from '@/data/queries/use-sidebar-pins';
import type { ReactNode } from 'react';

type Preferences = ReturnType< typeof useSidebarPreferences >;

function SortMenu( {
	label,
	children,
	icon = <SortIcon />,
	onCreateSection,
	filter = 'all',
}: {
	label: string;
	children: ReactNode;
	icon?: ReactNode;
	onCreateSection?: () => void;
	filter?: SiteFilter;
} ) {
	return (
		<Menu.Root>
			<Menu.Trigger
				render={
					<SidebarIconButton
						icon={ icon }
						label={ label }
						className={ styles.groupHoverAction }
						data-filtered={ filter !== 'all' || undefined }
						aria-description={ filter !== 'all' ? getSiteFilterLabel( filter ) : undefined }
					/>
				}
			/>
			<Menu.Popup side="bottom" align="start">
				{ children }
				{ onCreateSection && (
					<>
						<Menu.Separator />
						<Menu.Item onClick={ onCreateSection }>
							<PlusIcon />
							{ __( 'New section' ) }
						</Menu.Item>
					</>
				) }
			</Menu.Popup>
		</Menu.Root>
	);
}

export function PinnedSortMenu( {
	pinnedSort,
	save,
	onCreateSection,
}: Pick< Preferences, 'pinnedSort' | 'save' > & { onCreateSection?: () => void } ) {
	const sortLabel = __( 'Sort pinned by' );
	return (
		<SortMenu
			label={ onCreateSection ? __( 'Options for Pinned' ) : __( 'Sort by' ) }
			onCreateSection={ onCreateSection }
		>
			<Menu.SubmenuRoot>
				<Menu.SubmenuTrigger>
					<PinIcon />
					{ sortLabel }
				</Menu.SubmenuTrigger>
				<Menu.SubmenuPopup>
					<Menu.RadioGroup
						aria-label={ sortLabel }
						value={ pinnedSort }
						onValueChange={ ( sidebarPinnedSort ) => save( { sidebarPinnedSort } ) }
					>
						<Menu.RadioItem value="type">{ __( 'Type' ) }</Menu.RadioItem>
						<Menu.RadioItem value="manual">{ __( 'Manual order' ) }</Menu.RadioItem>
					</Menu.RadioGroup>
				</Menu.SubmenuPopup>
			</Menu.SubmenuRoot>
		</SortMenu>
	);
}

export function SitesSortMenu( {
	siteSort,
	chatSort,
	save,
	onSiteSort,
	filter,
	onFilter,
}: Pick< Preferences, 'siteSort' | 'chatSort' | 'save' > & {
	onSiteSort: ( sort: Preferences[ 'siteSort' ] ) => void;
	filter: SiteFilter;
	onFilter?: ( filter: SiteFilter ) => void;
} ) {
	const context = useContext( SiteSectionContext );
	return (
		<SortMenu
			label={ context || onFilter ? __( 'Options for Sites' ) : __( 'Sort by' ) }
			icon={ <FilterIcon /> }
			filter={ filter }
			onCreateSection={ context ? () => context.create() : undefined }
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
						onValueChange={ onSiteSort }
					>
						<Menu.RadioItem value="name">{ __( 'Name' ) }</Menu.RadioItem>
						<Menu.RadioItem value="type">{ __( 'Type' ) }</Menu.RadioItem>
						<Menu.RadioItem value="domain">{ __( 'Domain' ) }</Menu.RadioItem>
						<Menu.RadioItem value="created">{ __( 'Newest created' ) }</Menu.RadioItem>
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
				<Menu.SubmenuPopup>
					<Menu.RadioGroup
						aria-label={ __( 'Sort chats by' ) }
						value={ chatSort }
						onValueChange={ ( sidebarChatSort ) => save( { sidebarChatSort } ) }
					>
						<Menu.RadioItem value="updated">{ __( 'Last updated' ) }</Menu.RadioItem>
						<Menu.RadioItem value="manual">{ __( 'Manual order' ) }</Menu.RadioItem>
					</Menu.RadioGroup>
				</Menu.SubmenuPopup>
			</Menu.SubmenuRoot>
			{ onFilter && <SiteFilterMenu filter={ filter } onChange={ onFilter } /> }
		</SortMenu>
	);
}
