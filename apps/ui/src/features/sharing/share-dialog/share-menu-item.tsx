import { isSnapshotExpired } from '@studio/common/lib/snapshots';
import { Menu } from '@studio/ds';
import { useOffline } from '@studio/ds/hooks';
import { PlusIcon, DuplicateIcon, ExternalLinkIcon, GlobeIcon, ShareIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { useConnector } from '@/data/core';
import { useAuthUser } from '@/data/queries/use-auth-user';
import { usePublishPreviewSite } from '@/data/queries/use-preview-site';
import { useSnapshotUsage, useSnapshots } from '@/data/queries/use-snapshots';
import { trackPreviewLink } from '@/data/preview-link-tracks';
import { getSnapshotUrl } from '@/data/snapshot-url';
import { useSiteSyncActivity } from '@/data/sync-activity';
import { CopyLinkMenuItem } from '@/features/clipboard';
import type { SiteDetails, Snapshot } from '@/data/core';

function PreviewLink( {
	snapshot,
	sequence,
	visit = false,
}: {
	snapshot: Snapshot;
	sequence: number;
	visit?: boolean;
} ) {
	const connector = useConnector();
	const url = getSnapshotUrl( snapshot );
	const label = snapshot.name || sprintf( __( 'Preview %d' ), snapshot.sequence ?? sequence );
	if ( ! visit ) {
		return (
			<CopyLinkMenuItem
				showCopyNotice
				url={ url }
				label={ label }
				onCopy={ () => trackPreviewLink( connector, snapshot, 'copy', 'share_menu' ) }
			/>
		);
	}
	return (
		<Menu.Item
			onClick={ () => {
				trackPreviewLink( connector, snapshot, 'open', 'share_menu' );
				void connector.openExternalUrl( url );
			} }
		>
			<GlobeIcon />
			<span>{ label }</span>
			<ExternalLinkIcon data-icon="inline-end" />
		</Menu.Item>
	);
}

export function SiteShareMenuItem( { site, disabled }: { site: SiteDetails; disabled: boolean } ) {
	const user = useAuthUser();
	const snapshots = useSnapshots( user.data?.id );
	const usage = useSnapshotUsage( user.data?.id );
	const publish = usePublishPreviewSite();
	const activity = useSiteSyncActivity( site.id );
	const offline = useOffline();
	const canCreate =
		!! user.data &&
		usage.isSuccess &&
		!! usage.data &&
		! usage.data.siteCreationBlocked &&
		usage.data.siteCount < usage.data.siteLimit;
	const createDisabled =
		disabled || offline || publish.isPending || activity?.kind === 'pending' || ! canCreate;
	const createPreview = () => {
		if ( createDisabled ) return;
		publish.mutate( { siteId: site.id } );
	};
	const previews = ( snapshots.data ?? [] )
		.filter( ( snapshot ) => snapshot.localSiteId === site.id && ! isSnapshotExpired( snapshot ) )
		.sort( ( a, b ) => b.date - a.date );
	const supportsPreviews = site.databaseEngine !== 'mysql';
	if ( ! supportsPreviews && ! previews.length ) return null;
	return (
		<Menu.SubmenuRoot>
			<Menu.SubmenuTrigger disabled={ disabled }>
				<ShareIcon />
				{ __( 'Share' ) }
			</Menu.SubmenuTrigger>
			<Menu.SubmenuPopup>
				{ supportsPreviews && (
					<Menu.Item disabled={ createDisabled } onClick={ createPreview }>
						<PlusIcon />
						{ __( 'Create preview' ) }
					</Menu.Item>
				) }
				{ previews.length ? (
					<>
						{ supportsPreviews && <Menu.Separator /> }
						<Menu.SubmenuRoot>
							<Menu.SubmenuTrigger>
								<DuplicateIcon />
								{ __( 'Copy links' ) }
							</Menu.SubmenuTrigger>
							<Menu.SubmenuPopup>
								{ previews.map( ( snapshot, index ) => (
									<PreviewLink
										key={ snapshot.atomicSiteId }
										snapshot={ snapshot }
										sequence={ previews.length - index }
									/>
								) ) }
							</Menu.SubmenuPopup>
						</Menu.SubmenuRoot>
						<Menu.SubmenuRoot>
							<Menu.SubmenuTrigger>
								<GlobeIcon />
								{ __( 'Visit previews' ) }
							</Menu.SubmenuTrigger>
							<Menu.SubmenuPopup>
								{ previews.map( ( snapshot, index ) => (
									<PreviewLink
										key={ snapshot.atomicSiteId }
										snapshot={ snapshot }
										sequence={ previews.length - index }
										visit
									/>
								) ) }
							</Menu.SubmenuPopup>
						</Menu.SubmenuRoot>
					</>
				) : null }
			</Menu.SubmenuPopup>
		</Menu.SubmenuRoot>
	);
}
