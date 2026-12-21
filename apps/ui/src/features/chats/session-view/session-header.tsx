import { Button, Menu } from '@studio/ds';
import { __ } from '@wordpress/i18n';
import {
	STUDIO_AGENT,
	type ChatAgent,
	type ChatMember,
} from '@studio/agent/protocol/sessions/chat-members';
import { CloudIcon, GlobeIcon } from '@studio/ds/icons';
import { clsx } from 'clsx';
import { useTrafficLightSpace } from '@/data/host/use-traffic-light-space';
import { useWindowControlsInset } from '@/data/host/use-window-controls-inset';
import { useSidebarCollapsed } from '@/data/use-sidebar-collapsed';
import { isLiveSiteId } from '@/data/queries/use-live-sites';
import { getSiteDisplayName } from '@/data/site-display-name';
import { LiveSiteMenu, SiteMenu, SiteHeaderSpace, useSiteHeader } from '@/features/sites';
import styles from './style.module.css';
import type { SiteDetails } from '@/data/core';
import type { ReactNode } from 'react';

export function SessionHeader( {
	start,
	siteName,
	site,
	live = false,
	reserveSiteActions = true,
	members = [],
	availableAgents = [],
	onAddMember,
}: {
	start?: ReactNode;
	siteName?: string;
	site?: SiteDetails;
	live?: boolean;
	reserveSiteActions?: boolean;
	members?: ChatMember[];
	availableAgents?: ChatAgent[];
	onAddMember?: ( agent: ChatAgent ) => void;
} ) {
	const sidebarCollapsed = useSidebarCollapsed();
	const reserveTrafficLightSpace = useTrafficLightSpace().start;
	const windowControlsInset = useWindowControlsInset( 'toolbar' );
	const { host } = useSiteHeader();
	const withSiteActions = !! site && host !== null;
	const SiteIcon = live ? CloudIcon : GlobeIcon;

	return (
		<header
			data-site-header
			className={ clsx(
				styles.header,
				withSiteActions && styles.headerWithSiteActions,
				sidebarCollapsed && reserveTrafficLightSpace && styles.headerSidebarCollapsed
			) }
			style={
				windowControlsInset > 0
					? { paddingRight: `calc(var(--band-inset) + ${ windowControlsInset }px)` }
					: undefined
			}
		>
			<div data-site-header-reserved className={ styles.headerLead }>
				{ start }
				{ site && isLiveSiteId( site.id ) ? <LiveSiteMenu site={ site } /> : null }
				{ site && ! isLiveSiteId( site.id ) ? <SiteMenu site={ site } /> : null }
				{ ! site && siteName ? (
					<>
						<SiteIcon className={ styles.headerSiteIcon } />
						<span className={ styles.headerSite }>{ getSiteDisplayName( siteName ) }</span>
					</>
				) : null }
			</div>

			<span className={ styles.headerSpacer } aria-hidden="true" />
			{ ( members.some( ( member ) => member.kind === 'agent' && member.id !== STUDIO_AGENT.id ) ||
				members.filter( ( member ) => member.kind === 'person' ).length > 1 ||
				availableAgents.length > 0 ) && (
				<div className={ styles.chatMembers }>
					{ members.map( ( member ) => (
						<span
							key={ member.id }
							className={ styles.memberAvatar }
							title={ member.name ?? member.id }
							aria-label={ member.name ?? member.id }
						>
							{ member.avatar ? (
								<img src={ member.avatar } alt="" />
							) : (
								( member.name ?? member.id ).slice( 0, 1 ).toUpperCase()
							) }
						</span>
					) ) }
					{ !! availableAgents.length && (
						<Menu.Root>
							<Menu.Trigger render={ <Button variant="ghost" /> }>
								{ __( 'Add member' ) }
							</Menu.Trigger>
							<Menu.Popup>
								{ availableAgents.map( ( agent ) => (
									<Menu.Item key={ agent.id } onClick={ () => onAddMember?.( agent ) }>
										{ agent.name }
									</Menu.Item>
								) ) }
							</Menu.Popup>
						</Menu.Root>
					) }
				</div>
			) }
			{ withSiteActions && reserveSiteActions ? <SiteHeaderSpace /> : null }
		</header>
	);
}
