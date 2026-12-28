import { Menu, SidebarMenuButton, SidebarMenuLabel } from '@studio/ds';
import { ChevronDownIcon, PlusIcon, UsersIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { useRef, useState, type ComponentProps, type RefObject } from 'react';
import { useConnector } from '@/data/core';
import { useAuthUser } from '@/data/queries/use-auth-user';
import { useOrganizationBots } from '@/data/queries/use-organization-bots';
import { useSiteOrganizationMembers } from '@/data/queries/use-site-members';
import { getSiteDisplayName } from '@/data/site-display-name';
import { MembersDialog } from '@/features/chats';
import styles from './style.module.css';
import type { SidebarOrganization } from './sidebar-organization';
import type { SiteDetails } from '@/data/core';
import type { SiteMember } from '@studio/providers';

export function OrganizationSwitcher( {
	organization,
	onNewChannel,
}: {
	organization: SidebarOrganization;
	onNewChannel?: ( trigger: RefObject< HTMLButtonElement | null > ) => void;
} ) {
	const { data: user } = useAuthUser();
	const personalName = user?.displayName || __( 'My organization' );
	const { organizations, site, select } = organization;
	const [ open, setOpen ] = useState( false );
	const trigger = useRef< HTMLButtonElement >( null );
	const name = site ? getSiteDisplayName( site.name ) : personalName;
	const dialogProps = { onClose: () => setOpen( false ), returnFocus: trigger };
	return (
		<>
			<Menu.Root>
				<Menu.Trigger
					ref={ trigger }
					aria-label={ sprintf( __( 'Organization: %s' ), name ) }
					render={ <SidebarMenuButton className={ styles.organizationTrigger } /> }
				>
					<SidebarMenuLabel>{ name }</SidebarMenuLabel>
					<ChevronDownIcon />
				</Menu.Trigger>
				<Menu.Popup>
					<Menu.Item onClick={ () => setOpen( true ) }>
						<UsersIcon data-icon="inline-start" />
						{ __( 'Members' ) }
					</Menu.Item>
					{ onNewChannel && (
						<Menu.Item onClick={ () => onNewChannel( trigger ) }>
							<PlusIcon />
							{ __( 'New channel' ) }
						</Menu.Item>
					) }
					{ organizations.length > 0 && <Menu.Separator /> }
					{ site && <Menu.Item onClick={ () => select() }>{ personalName }</Menu.Item> }
					{ organizations
						.filter( ( other ) => other.id !== site?.id )
						.map( ( other ) => (
							<Menu.Item key={ other.id } onClick={ () => select( other.id ) }>
								{ getSiteDisplayName( other.name ) }
							</Menu.Item>
						) ) }
				</Menu.Popup>
			</Menu.Root>
			{ open &&
				( site ? (
					<LiveOrganizationMembers key={ site.id } site={ site } { ...dialogProps } />
				) : (
					<PersonalOrganizationMembers { ...dialogProps } />
				) ) }
		</>
	);
}

type DialogProps = Omit<
	ComponentProps< typeof MembersDialog >,
	'members' | 'onSave' | 'loadingLabel'
>;

function LiveOrganizationMembers( { site, ...props }: DialogProps & { site: SiteDetails } ) {
	return <MembersDialog { ...props } members={ useSiteOrganizationMembers( site ) } />;
}

function PersonalOrganizationMembers( props: DialogProps ) {
	const { capabilities } = useConnector();
	const user = useAuthUser();
	const bots = useOrganizationBots( { enabled: capabilities.localMachine } );
	const members: SiteMember[] = [
		{
			type: 'person',
			id: String( user.data?.id ?? 'you' ),
			name: user.data?.displayName || __( 'You' ),
		},
		...( bots.data ?? [] ).map( ( { id, name, icon } ) => ( {
			type: 'bot' as const,
			id,
			name,
			avatar: icon,
			policy: {},
			overrides: {},
		} ) ),
	];
	return (
		<MembersDialog
			{ ...props }
			members={ {
				data:
					! user.isPending && ( ! capabilities.localMachine || bots.isSuccess )
						? { members, canUpdate: false }
						: undefined,
				error: user.error ?? bots.error,
			} }
		/>
	);
}
