import { Menu, SidebarIconButton } from '@studio/ds';
import { EllipsisVerticalIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { sitePinKey } from '@/data/queries/use-sidebar-pins';
import {
	SiteMenuItems,
	SiteSectionSubmenu,
	type SiteActions,
	type useLiveSiteActions,
} from '@/features/sites';
import { BulkMenu, useIsBulkTarget } from './selection';
import { getSiteRowName } from './site-order';
import type { MouseEvent, PointerEvent, ReactElement, ReactNode, RefObject } from 'react';

type RowMenuProps = {
	actions: SiteActions | ReturnType< typeof useLiveSiteActions >;
	open: boolean;
	onOpenChange: ( open: boolean ) => void;
	children: ReactNode;
};

const stopPropagation = ( event: MouseEvent< HTMLElement > | PointerEvent< HTMLElement > ) =>
	event.stopPropagation();

export function SiteRowMenu( {
	actions,
	trigger,
	open,
	onOpenChange,
	children,
}: RowMenuProps & { trigger: ReactElement } ) {
	const { site, shortcuts } = actions;
	const bulk = useIsBulkTarget( sitePinKey( site.id ) );
	return (
		<Menu.ContextMenuRoot open={ open } onOpenChange={ onOpenChange }>
			<Menu.ContextMenuTrigger render={ trigger } { ...shortcuts } />
			{ bulk ? (
				<BulkMenu
					sourceSiteId={ site.id }
					onClose={ () => onOpenChange( false ) }
					onClick={ stopPropagation }
					onPointerDown={ stopPropagation }
				/>
			) : (
				<Menu.ContextPopup
					aria-label={ getSiteRowName( site ) }
					onClick={ stopPropagation }
					onPointerDown={ stopPropagation }
					{ ...shortcuts }
				>
					{ children }
				</Menu.ContextPopup>
			) }
		</Menu.ContextMenuRoot>
	);
}

export function SiteRowActionsMenu( {
	actions,
	open,
	onOpenChange,
	children,
	'data-state': state,
	triggerRef,
}: RowMenuProps & {
	'data-state'?: 'running';
	triggerRef?: RefObject< HTMLButtonElement | null >;
} ) {
	const name = getSiteRowName( actions.site );
	return (
		<Menu.Root modal={ false } open={ open } onOpenChange={ onOpenChange }>
			<Menu.Trigger
				render={
					<SidebarIconButton
						ref={ triggerRef }
						icon={ <EllipsisVerticalIcon /> }
						label={ sprintf( __( 'Actions for %s' ), name ) }
						data-state={ state }
						{ ...actions.shortcuts }
					/>
				}
			/>
			<Menu.Popup aria-label={ name } { ...actions.shortcuts }>
				{ children }
			</Menu.Popup>
		</Menu.Root>
	);
}

export function LocalRowMenuItems( {
	actions,
	closeMenu,
	sectionMenu = <SiteSectionSubmenu siteIds={ [ actions.site.id ] } pinned={ actions.pinned } />,
}: {
	actions: SiteActions;
	closeMenu: () => void;
	sectionMenu?: ReactNode;
} ) {
	return (
		<SiteMenuItems
			actions={ actions }
			closeMenu={ closeMenu }
			inSidebar
			sectionMenu={ sectionMenu }
		/>
	);
}
