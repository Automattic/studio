import { Button, IconButton } from '@studio/ds';
import { TrashIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { useState } from 'react';
import { useCheckpoints, useCheckpointStorage } from '@/data/queries/use-checkpoints';
import { useUserLocale } from '@/data/queries/use-user-locale';
import {
	DeleteAllCheckpointsDialog,
	DeleteCheckpointDialog,
	describeCheckpoint,
	formatCheckpointSize,
	RestoreCheckpointDialog,
	SaveCheckpointDialog,
} from '@/features/checkpoints';
import {
	SettingsGroup,
	SettingsLoadState,
	SettingsRow,
} from '@/features/settings/settings-view/rows';
import styles from './style.module.css';
import type { Checkpoint, SiteDetails } from '@/data/core';

function CheckpointRow( {
	checkpoint,
	onRestore,
	onDelete,
}: {
	checkpoint: Checkpoint;
	onRestore: () => void;
	onDelete: () => void;
} ) {
	const locale = useUserLocale();
	return (
		<SettingsRow
			title={ describeCheckpoint( checkpoint ) }
			clampTitle
			description={ new Date( checkpoint.createdAt ).toLocaleString( locale, {
				dateStyle: 'medium',
				timeStyle: 'short',
			} ) }
		>
			{ ( control ) => (
				<div className={ styles.checkpointActions }>
					<Button { ...control } onClick={ onRestore }>
						{ __( 'Restore' ) }
					</Button>
					<IconButton
						{ ...control }
						variant="muted-ghost"
						destructive
						icon={ <TrashIcon /> }
						label={ __( 'Delete checkpoint' ) }
						onClick={ onDelete }
					/>
				</div>
			) }
		</SettingsRow>
	);
}

/** A site's checkpoints, and saving one now. */
export function SiteCheckpoints( { site }: { site: SiteDetails } ) {
	const checkpoints = useCheckpoints( site.id );
	const storage = useCheckpointStorage( site.id );
	const locale = useUserLocale();
	const [ saving, setSaving ] = useState( false );
	const [ restoring, setRestoring ] = useState< Checkpoint | null >( null );
	const [ deleting, setDeleting ] = useState< Checkpoint | null >( null );
	const [ deletingAll, setDeletingAll ] = useState( false );
	return (
		<div className={ styles.sections }>
			<SettingsGroup
				title={ __( 'Checkpoints' ) }
				description={ __(
					'A checkpoint saves the site’s files and database, so you can restore them later.'
				) }
			>
				<SettingsRow
					title={ __( 'Save a checkpoint now' ) }
					description={ __( 'Checkpoints you save yourself are kept until you delete them.' ) }
				>
					<Button onClick={ () => setSaving( true ) }>{ __( 'Save checkpoint…' ) }</Button>
				</SettingsRow>
			</SettingsGroup>
			<SettingsGroup settingId="site-checkpoint-list" title={ __( 'Saved checkpoints' ) }>
				{ checkpoints.isPending || checkpoints.isError ? (
					<SettingsLoadState
						loadFailed={ checkpoints.isError }
						onRetry={ () => void checkpoints.refetch() }
					/>
				) : null }
				{ checkpoints.data?.length === 0 ? (
					<div className={ styles.empty }>{ __( 'No checkpoints yet.' ) }</div>
				) : null }
				{ checkpoints.data?.map( ( checkpoint ) => (
					<CheckpointRow
						key={ checkpoint.id }
						checkpoint={ checkpoint }
						onRestore={ () => setRestoring( checkpoint ) }
						onDelete={ () => setDeleting( checkpoint ) }
					/>
				) ) }
				{ checkpoints.data?.length ? (
					<SettingsRow
						title={ __( 'Delete all checkpoints' ) }
						description={
							storage.isSuccess
								? sprintf(
										/* translators: %s: disk space, e.g. 1.2 GB */
										__( 'They use %s, including the ones you saved yourself.' ),
										formatCheckpointSize( storage.data, locale )
								  )
								: __( 'Including the ones you saved yourself.' )
						}
					>
						<Button onClick={ () => setDeletingAll( true ) }>{ __( 'Delete all' ) }</Button>
					</SettingsRow>
				) : null }
			</SettingsGroup>
			<SaveCheckpointDialog site={ site } open={ saving } onOpenChange={ setSaving } />
			{ restoring ? (
				<RestoreCheckpointDialog
					open
					site={ site }
					checkpointId={ restoring.id }
					onClose={ () => setRestoring( null ) }
				/>
			) : null }
			{ deleting ? (
				<DeleteCheckpointDialog
					open
					siteId={ site.id }
					checkpoint={ deleting }
					onClose={ () => setDeleting( null ) }
				/>
			) : null }
			<DeleteAllCheckpointsDialog
				site={ site }
				open={ deletingAll }
				onClose={ () => setDeletingAll( false ) }
			/>
		</div>
	);
}
