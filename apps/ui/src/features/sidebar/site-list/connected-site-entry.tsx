import {
	Badge,
	SidebarIconButton,
	SidebarMenu,
	SidebarMenuActions,
	SidebarMenuButton,
	SidebarMenuItem,
	SidebarMenuLabel,
	SidebarMenuRow,
} from '@studio/ds';
import { ChevronDownIcon, ChevronRightIcon, TriangleAlertIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { useState, type ReactNode } from 'react';
import { useSiteAgentActivity } from '@/data/agent-runs/use-agent-run';
import { getSiteType, siteIcons } from '@/data/site-environment';
import styles from './style.module.css';
import type { SiteDetails } from '@/data/core';
import type { ReorderableItemProps } from '@/features/sidebar/reorderable-list';

export function ConnectedSiteEntry( {
	name,
	site,
	placeIds,
	sessionIds,
	itemProps,
	openPlace,
	chatKey,
	onFold,
	onOpen,
	children,
}: {
	name: string;
	site: SiteDetails;
	placeIds: string[];
	sessionIds: string[];
	itemProps?: ReorderableItemProps;
	openPlace: boolean;
	chatKey?: string;
	onFold: () => void;
	onOpen: () => void;
	children: ReactNode;
} ) {
	const [ expanded, setExpanded ] = useState( openPlace || !! chatKey );
	const [ previous, setPrevious ] = useState( { openPlace, chatKey } );
	if ( previous.openPlace !== openPlace || previous.chatKey !== chatKey ) {
		setPrevious( { openPlace, chatKey } );
		if ( openPlace || ( chatKey && chatKey !== previous.chatKey ) ) setExpanded( true );
	}
	const SiteIcon = siteIcons[ getSiteType( site.liveRemote?.site ) ];
	const isPreview = !! itemProps?.[ 'data-reorder-preview' ];
	const needsInput = useSiteAgentActivity( sessionIds ) === 'pending-question';
	const showPlaces = expanded && ! isPreview && ! itemProps?.[ 'data-drag-source' ];
	return (
		<SidebarMenuItem
			{ ...itemProps }
			className={ clsx( styles.site, itemProps?.className ) }
			data-place-ids={ placeIds.join( ',' ) }
		>
			<SidebarMenuRow>
				<SidebarMenuButton
					aria-expanded={ !! showPlaces }
					aria-keyshortcuts={ itemProps?.[ 'data-reorder-keys' ] }
					onClick={ () => {
						setExpanded( true );
						onOpen();
					} }
				>
					<SiteIcon />
					<SidebarMenuLabel>{ name }</SidebarMenuLabel>
				</SidebarMenuButton>
				{ ! isPreview && (
					<SidebarMenuActions data-reorder-exclude>
						{ ! expanded && needsInput && (
							<Badge
								className={ styles.needsInputBadge }
								variant="accent"
								size="icon"
								role="status"
								aria-label={ __( 'WordPress Studio needs an answer.' ) }
							>
								<TriangleAlertIcon />
							</Badge>
						) }
						<SidebarIconButton
							icon={ showPlaces ? <ChevronDownIcon /> : <ChevronRightIcon /> }
							label={ sprintf( __( 'Places for %s' ), name ) }
							aria-expanded={ !! showPlaces }
							onClick={ () => {
								if ( expanded ) onFold();
								setExpanded( ! expanded );
							} }
						/>
					</SidebarMenuActions>
				) }
			</SidebarMenuRow>
			{ showPlaces && <SidebarMenu className={ styles.places }>{ children }</SidebarMenu> }
		</SidebarMenuItem>
	);
}
