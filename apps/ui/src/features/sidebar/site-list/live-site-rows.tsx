import {
	Badge,
	SidebarMenu,
	SidebarMenuButton,
	SidebarMenuItem,
	SidebarMenuLabel,
} from '@studio/ds';
import { GlobeIcon } from '@studio/ds/icons';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import { __ } from '@wordpress/i18n';
import type { LiveSite } from '@/data/live-sites';

// Experimental: WordPress.com sites worked on live through their own agent, opened like a local site.
export function LiveSiteRows( { sites, onOpen }: { sites: LiveSite[]; onOpen?: () => void } ) {
	const navigate = useNavigate();
	const pathname = useRouterState( { select: ( state ) => state.location.pathname } );
	return (
		<SidebarMenu>
			{ sites.map( ( site ) => {
				const active = pathname === `/live-sites/${ site.blogId }`;
				return (
					<SidebarMenuItem key={ site.blogId }>
						<SidebarMenuButton
							active={ active }
							aria-current={ active ? 'page' : undefined }
							onClick={ () => {
								onOpen?.();
								void navigate( {
									to: '/live-sites/$blogId',
									params: { blogId: String( site.blogId ) },
								} );
							} }
						>
							<GlobeIcon />
							<SidebarMenuLabel>{ site.name }</SidebarMenuLabel>
							<Badge variant="muted">{ __( 'Live' ) }</Badge>
						</SidebarMenuButton>
					</SidebarMenuItem>
				);
			} ) }
		</SidebarMenu>
	);
}
