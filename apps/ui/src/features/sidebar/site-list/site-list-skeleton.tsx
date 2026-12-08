import { SidebarMenu, SidebarMenuItem, SidebarMenuSkeleton } from '@studio/ds';

export function SiteListSkeleton() {
	return (
		<SidebarMenu aria-hidden="true">
			{ [ '46%', '58%', '38%' ].map( ( width ) => (
				<SidebarMenuItem key={ width }>
					<SidebarMenuSkeleton width={ width } />
				</SidebarMenuItem>
			) ) }
		</SidebarMenu>
	);
}
