import { Menu, SidebarMenuButton, SidebarMenuLabel } from '@studio/ds';
import { ChevronDownIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { useAuthUser } from '@/data/queries/use-auth-user';
import { getSiteDisplayName } from '@/data/site-display-name';
import styles from './style.module.css';
import type { SidebarOrganization } from './sidebar-organization';

export function OrganizationSwitcher( { organization }: { organization: SidebarOrganization } ) {
	const { data: user } = useAuthUser();
	const personalName = user?.displayName || __( 'My organization' );
	const { organizations, site, select } = organization;
	if ( ! organizations.length ) {
		return <div className={ styles.organizationName }>{ personalName }</div>;
	}
	const name = site ? getSiteDisplayName( site.name ) : personalName;
	return (
		<Menu.Root>
			<Menu.Trigger
				aria-label={ sprintf( __( 'Switch organization: %s' ), name ) }
				render={ <SidebarMenuButton className={ styles.organizationTrigger } /> }
			>
				<SidebarMenuLabel>{ name }</SidebarMenuLabel>
				<ChevronDownIcon />
			</Menu.Trigger>
			<Menu.Popup>
				<Menu.RadioGroup
					value={ site?.id ?? '' }
					onValueChange={ ( id ) => select( id || undefined ) }
				>
					<Menu.RadioItem value="">{ personalName }</Menu.RadioItem>
					{ organizations.map( ( site ) => (
						<Menu.RadioItem key={ site.id } value={ site.id }>
							{ getSiteDisplayName( site.name ) }
						</Menu.RadioItem>
					) ) }
				</Menu.RadioGroup>
			</Menu.Popup>
		</Menu.Root>
	);
}
