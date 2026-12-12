import { Menu } from '@studio/ds';
import { CloudIcon, GlobeIcon } from '@studio/ds/icons';
import { formatRemoteSite } from '@studio/providers';
import { useQueries } from '@tanstack/react-query';
import { __, sprintf } from '@wordpress/i18n';
import { useConnector } from '@/data/core';
import { useLiveSites } from '@/data/queries/use-live-sites';
import { remoteSitesQueryKey, useSitesProviders } from '@/data/queries/use-remote-sites';
import { canCreateLocalCopy, getOpenRemoteLabel } from '@/data/site-environment';
import { useOpenSite } from '@/data/use-open-site';
import { pendingLocalCopySlot } from './pending-remote-site';
import { useOpenAddSite } from './use-open-add-site';
import { useLocalCopies, useOpenHostedSite } from './use-site-copies';
import type { SiteDetails } from '@/data/core';

export function LocalCopyMenuItems( {
	remote,
}: {
	remote: NonNullable< SiteDetails[ 'liveRemote' ] >;
} ) {
	const { site, provider } = remote;
	const { copies, loading, error } = useLocalCopies( provider, site.id );
	const openSite = useOpenSite();
	const openAddSite = useOpenAddSite();
	const providers = useSitesProviders( 'pull' );
	if ( loading || error ) return null;
	if ( copies.length )
		return copies.map( ( copy ) => (
			<Menu.Item key={ copy.id } onClick={ () => openSite( copy ) }>
				<GlobeIcon />
				{ copies.length === 1
					? __( 'Open local site' )
					: sprintf(
							/* translators: %s: name of the local copy. */
							__( 'Open local site %s' ),
							copy.name
					  ) }
			</Menu.Item>
		) );
	if ( ! providers.includes( provider ) || ! canCreateLocalCopy( site ) ) return null;
	return (
		<Menu.Item
			onClick={ () => {
				pendingLocalCopySlot.set( remote );
				openAddSite( 'connect' );
			} }
		>
			<GlobeIcon />
			{ __( 'Set up local site…' ) }
		</Menu.Item>
	);
}

export function HostedSiteMenuItems( { siteId }: { siteId: string } ) {
	const connector = useConnector();
	const providers = useSitesProviders( 'pull' );
	const live = useLiveSites();
	const openSite = useOpenSite();
	const openHosted = useOpenHostedSite();
	const connections = useQueries( {
		queries: providers.map( ( provider ) => ( {
			queryKey: remoteSitesQueryKey( provider, siteId ),
			queryFn: () => connector.getRemoteSites( provider, siteId ),
		} ) ),
	} );
	const targets = providers.flatMap( ( provider, i ) =>
		( connections[ i ].data ?? [] ).flatMap( ( remote ) => {
			const id = formatRemoteSite( provider, remote.id );
			const site = live.data?.find( ( item ) => item.id === id );
			if ( ! site && provider !== 'ssh' ) return [];
			return [ { id, site, provider, remote } ];
		} )
	);
	const items = targets.map( ( { id, site, provider, remote } ) => {
		const label = getOpenRemoteLabel( site?.liveRemote?.site ?? remote );
		return (
			<Menu.Item
				key={ id }
				onClick={ () =>
					site ? openSite( site ) : void openHosted( provider, remote, { save: 'if-missing' } )
				}
			>
				<CloudIcon />
				{ targets.length === 1
					? label
					: sprintf(
							/* translators: 1: action, 2: site address. */
							__( '%1$s (%2$s)' ),
							label,
							site?.url ?? remote.url
					  ) }
			</Menu.Item>
		);
	} );
	if ( items.length < 2 ) return items;
	return (
		<Menu.SubmenuRoot>
			<Menu.SubmenuTrigger>
				<CloudIcon />
				{ __( 'Open hosted site' ) }
			</Menu.SubmenuTrigger>
			<Menu.SubmenuPopup>{ items }</Menu.SubmenuPopup>
		</Menu.SubmenuRoot>
	);
}
