import { isSnapshotExpired } from '@studio/common/lib/snapshots';
import { Button, IconButton, Empty, Field } from '@studio/ds';
import { PencilIcon, TrashIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { useState } from 'react';
import { useConnector } from '@/data/core';
import { trackPreviewLink } from '@/data/preview-link-tracks';
import { useAuthUser } from '@/data/queries/use-auth-user';
import { useSnapshots } from '@/data/queries/use-snapshots';
import { useUserLocale } from '@/data/queries/use-user-locale';
import { getSnapshotHostname, getSnapshotUrl } from '@/data/snapshot-url';
import { AccountPrompt, previewSiteImage } from '@/features/account';
import { CopyButton } from '@/features/chats';
import { previewExpiry, RenamePreview, DeletePreviewDialog } from '@/features/sharing';

import { SettingsGroup, SettingsRow } from './rows';
import styles from './style.module.css';
import { PreviewSitesUsage } from './usage-panel';
import type { Snapshot } from '@/data/core';

function PreviewRow( {
	snapshot,
	onDelete,
}: {
	snapshot: Snapshot;
	onDelete: ( snapshot: Snapshot ) => void;
} ) {
	const connector = useConnector();
	const locale = useUserLocale();
	const [ renaming, setRenaming ] = useState( false );
	const expired = isSnapshotExpired( snapshot );
	const url = getSnapshotUrl( snapshot );
	if ( renaming ) {
		return (
			<Field>
				<RenamePreview snapshot={ snapshot } onDone={ () => setRenaming( false ) } />
			</Field>
		);
	}
	return (
		<SettingsRow
			title={ snapshot.name || __( 'Preview site' ) }
			description={
				<>
					{ expired ? (
						<span className={ styles.previewUrl }>{ getSnapshotHostname( snapshot ) }</span>
					) : (
						<button
							type="button"
							className={ styles.previewLink }
							title={ url }
							onClick={ () => {
								trackPreviewLink( connector, snapshot, 'open', 'settings' );
								void connector.openExternalUrl( url );
							} }
						>
							{ getSnapshotHostname( snapshot ) }
						</button>
					) }
					<span className={ styles.previewExpiry }>
						{ expired ? __( 'Expired' ) : previewExpiry( snapshot, locale, {} ) }
					</span>
				</>
			}
		>
			<div className={ styles.previewActions }>
				<CopyButton
					text={ url }
					label={ __( 'Copy link' ) }
					disabled={ expired }
					onCopy={ () => trackPreviewLink( connector, snapshot, 'copy', 'settings' ) }
				/>
				{ expired ? null : (
					<IconButton
						variant="muted-ghost"
						icon={ <PencilIcon /> }
						label={ __( 'Rename preview' ) }
						onClick={ () => setRenaming( true ) }
					/>
				) }
				<IconButton
					variant="muted-ghost"
					destructive
					icon={ <TrashIcon /> }
					label={ expired ? __( 'Remove expired preview' ) : __( 'Delete preview' ) }
					onClick={ () => onDelete( snapshot ) }
				/>
			</div>
		</SettingsRow>
	);
}

function PreviewsEmptyState() {
	return (
		<SettingsGroup>
			<SettingsRow
				title={ __( 'Share a preview of your site' ) }
				description={ __(
					'Start a site and click Share in the top right. Copy the preview link to share your work with anyone.'
				) }
			>
				<div aria-hidden="true" className={ styles.previewIllustration }>
					<div className={ styles.previewIllustrationBar }>
						<span className={ styles.previewIllustrationButton }>{ __( 'Share' ) }</span>
					</div>
					<img src={ previewSiteImage } alt="" />
				</div>
			</SettingsRow>
		</SettingsGroup>
	);
}

export function SharingPanel() {
	const connector = useConnector();
	const user = useAuthUser();
	const snapshots = useSnapshots( user.data?.id );

	const [ deleting, setDeleting ] = useState< Snapshot | null >( null );

	const confirmDelete = ( snapshot: Snapshot ) => {
		setDeleting( snapshot );
	};
	const [ showExpired, setShowExpired ] = useState( false );

	if ( user.isPending ) {
		return <div className={ styles.state }>{ __( 'Loading…' ) }</div>;
	}
	if ( ! user.data ) {
		return (
			<Empty>
				<AccountPrompt
					flush
					showStudioIcon={ false }
					title={ __( 'Share your WordPress' ) }
					description={ __(
						'Create an account or log in to share previews and keep your sites in sync.'
					) }
					source="previews_tab"
					analytics={ { placement: 'settings_sharing', intent: 'share' } }
				/>
			</Empty>
		);
	}

	const previews = [ ...( snapshots.data ?? [] ) ].sort( ( a, b ) => b.date - a.date );
	const live = previews.filter( ( snapshot ) => ! isSnapshotExpired( snapshot ) );
	const expired = previews.filter( isSnapshotExpired );
	return (
		<div className={ styles.preferencesPanel }>
			<SettingsGroup>
				<SettingsRow
					title={ __( 'Sharing previews on WordPress.com' ) }
					description={
						<>
							{ __(
								'Share a temporary copy of your local site with anyone. A preview site expires if it goes about a week without an update.'
							) }{ ' ' }
							<Button
								variant="inline-accent"
								size="inline"
								onClick={ () =>
									void connector.openExternalUrl( 'https://wordpress.studio/docs/preview-sites/' )
								}
							>
								{ __( 'Learn more…' ) }
							</Button>
						</>
					}
				/>
			</SettingsGroup>
			<PreviewSitesUsage />
			{ snapshots.error ? (
				<div className={ styles.errorMessage }>{ snapshots.error.message }</div>
			) : null }
			{ snapshots.isPending ? (
				<div className={ styles.state }>{ __( 'Loading…' ) }</div>
			) : live.length ? (
				<SettingsGroup title={ __( 'Live previews' ) }>
					{ live.map( ( snapshot ) => (
						<PreviewRow
							key={ snapshot.atomicSiteId }
							snapshot={ snapshot }
							onDelete={ confirmDelete }
						/>
					) ) }
				</SettingsGroup>
			) : (
				<PreviewsEmptyState />
			) }
			{ expired.length ? (
				<div>
					<Button
						variant="inline-accent"
						size="inline"
						className={ styles.expiredToggle }
						aria-expanded={ showExpired }
						onClick={ () => setShowExpired( ! showExpired ) }
					>
						{ sprintf(
							/* translators: %d: number of expired previews */
							showExpired ? __( 'Hide expired previews (%d)' ) : __( 'Show expired previews (%d)' ),
							expired.length
						) }
					</Button>
					{ showExpired ? (
						<SettingsGroup title={ __( 'Expired previews' ) }>
							{ expired.map( ( snapshot ) => (
								<PreviewRow
									key={ snapshot.atomicSiteId }
									snapshot={ snapshot }
									onDelete={ confirmDelete }
								/>
							) ) }
						</SettingsGroup>
					) : null }
				</div>
			) : null }
			{ deleting &&
				previews.some( ( preview ) => preview.atomicSiteId === deleting.atomicSiteId ) && (
					<DeletePreviewDialog snapshot={ deleting } onClose={ () => setDeleting( null ) } />
				) }
		</div>
	);
}
