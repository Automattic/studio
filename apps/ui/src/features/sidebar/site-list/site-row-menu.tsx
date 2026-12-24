import { Menu } from '@studio/ds';
import { sitePinKey } from '@/data/queries/use-sidebar-pins';
import { getSiteDisplayName } from '@/data/site-display-name';
import { SiteMenuItems, SiteSectionSubmenu, type SiteActions } from '@/features/sites';
import { BulkMenu, useIsBulkTarget } from './selection';
import type { MouseEvent, PointerEvent, ReactElement } from 'react';

// Right-click quick actions for a sidebar site row. The row element itself is
// passed as `trigger` and rendered via the context-menu trigger's render prop,
// so no wrapper DOM is added around it (the sidebar's drag-reorder CSS and
// animation code rely on the row's DOM position).
export function SiteRowMenu( {
	actions,
	trigger,
	open,
	onOpenChange,
}: {
	actions: SiteActions;
	trigger: ReactElement;
	open: boolean;
	onOpenChange: ( open: boolean ) => void;
} ) {
	const { site } = actions;
	const bulk = useIsBulkTarget( sitePinKey( site.id ) );

	const stopMenuEventPropagation = (
		event: MouseEvent< HTMLElement > | PointerEvent< HTMLElement >
	) => {
		event.stopPropagation();
	};

	return (
		<Menu.ContextMenuRoot open={ open } onOpenChange={ onOpenChange }>
			<Menu.ContextMenuTrigger render={ trigger } { ...actions.shortcuts } />
			{ bulk ? (
				<BulkMenu
					sourceSiteId={ site.id }
					onClose={ () => onOpenChange( false ) }
					onClick={ stopMenuEventPropagation }
					onPointerDown={ stopMenuEventPropagation }
				/>
			) : (
				<Menu.ContextPopup
					aria-label={ getSiteDisplayName( site.name ) }
					onClick={ stopMenuEventPropagation }
					onPointerDown={ stopMenuEventPropagation }
					{ ...actions.shortcuts }
				>
					<SiteMenuItems
						closeMenu={ () => onOpenChange( false ) }
						actions={ actions }
						inSidebar
						sectionMenu={ <SiteSectionSubmenu siteIds={ [ site.id ] } pinned={ actions.pinned } /> }
					/>
				</Menu.ContextPopup>
			) }
		</Menu.ContextMenuRoot>
	);
}
