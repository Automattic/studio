import { Button, IconButton } from '@studio/ds';
import { TrashIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { useState } from 'react';
import { useCheckpoints, useCheckpointStorage } from '@/data/queries/use-checkpoints';
import { useUserLocale } from '@/data/queries/use-user-locale';
import { useSaveUserPreferences, useUserPreferences } from '@/data/queries/use-user-preferences';
import {
	DeleteAllCheckpointsDialog,
	DeleteCheckpointDialog,
	describeCheckpoint,
	formatCheckpointSize,
	RestoreCheckpointDialog,
	SaveCheckpointDialog,
} from '@/features/checkpoints';
import { SettingsHelpLink } from '@/features/settings/settings-help-link';
import {
	SettingsGroup,
	SettingsLoadState,
	SettingsRow,
	SettingsToggle,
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
	const label = describeCheckpoint( checkpoint );
	const savedAt = new Date( checkpoint.createdAt ).toLocaleString( locale, {
		dateStyle: 'medium',
		timeStyle: 'short',
	} );
	const details = label === undefined ? [] : [ savedAt ];
	if ( checkpoint.origin.kind === 'manual' && checkpoint.origin.savedBy ) {
		/* translators: %s: the display name of the person who saved the checkpoint */
		details.push( sprintf( __( 'Saved by %s' ), checkpoint.origin.savedBy ) );
	}
	return (
		<SettingsRow
			title={ label ?? savedAt }
			clampTitle
			description={ details.join( ' · ' ) || undefined }
		>
			{ ( control ) => (
				<div className={ styles.checkpointActions }>
					<Button { ...control } onClick={ onRestore }>
						{ __( 'Restore' ) }
					</Button>
					<IconButton
						{ ...control }
						variant="outline"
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

function AutomaticCheckpointRow() {
	const { data: preferences, isError, refetch } = useUserPreferences();
	const save = useSaveUserPreferences();
	if ( ! preferences ) {
		return <SettingsLoadState loadFailed={ isError } onRetry={ () => void refetch() } />;
	}

	const label = __( 'Save checkpoints automatically' );
	return (
		<SettingsRow
			settingId="checkpoints-enabled"
			title={ label }
			description={ __(
				'Applies to all sites. Saves a checkpoint before chat messages, pulls, and imports.'
			) }
			error={ save.isError ? __( 'Couldn’t save your settings. Try again.' ) : undefined }
		>
			<SettingsToggle
				label={ label }
				checked={ preferences.checkpointsEnabled ?? true }
				disabled={ save.isPending }
				onChange={ ( checkpointsEnabled ) => save.mutate( { checkpointsEnabled } ) }
			/>
		</SettingsRow>
	);
}

/** A site's checkpoint history and the controls for saving checkpoints. */
export function SiteCheckpoints( { site }: { site: SiteDetails } ) {
	const checkpoints = useCheckpoints( site.id );
	const storage = useCheckpointStorage( site.id );
	const locale = useUserLocale();
	const [ saving, setSaving ] = useState( false );
	const [ restoring, setRestoring ] = useState< Checkpoint | null >( null );
	const [ deleting, setDeleting ] = useState< Checkpoint | null >( null );
	const [ deletingAll, setDeletingAll ] = useState( false );
	const checkpointCount = checkpoints.data?.length ?? 0;
	const showHistory = checkpointCount > 0 || checkpoints.isPending || checkpoints.isError;
	return (
		<div className={ styles.sections }>
			<SettingsGroup title={ __( 'Save checkpoints' ) }>
				<SettingsRow
					title={ __( 'Save a checkpoint now' ) }
					description={
						<>
							{ __(
								'A checkpoint saves the site’s files and database, so you can restore them later.'
							) }{ ' ' }
							<SettingsHelpLink url="https://wordpress.studio/docs/sites/#checkpoints" />
						</>
					}
				>
					<Button onClick={ () => setSaving( true ) }>{ __( 'Save checkpoint…' ) }</Button>
				</SettingsRow>
				<AutomaticCheckpointRow />
			</SettingsGroup>
			{ showHistory && (
				<SettingsGroup
					settingId="site-checkpoint-list"
					title={ __( 'Saved checkpoints' ) }
					description={ __(
						'Restoring rolls back changes since the checkpoint. WordPress Studio saves your current site first.'
					) }
				>
					{ checkpoints.isPending || checkpoints.isError ? (
						<SettingsLoadState
							loadFailed={ checkpoints.isError }
							onRetry={ () => void checkpoints.refetch() }
						/>
					) : null }
					{ checkpoints.data?.map( ( checkpoint ) => (
						<CheckpointRow
							key={ checkpoint.id }
							checkpoint={ checkpoint }
							onRestore={ () => setRestoring( checkpoint ) }
							onDelete={ () => setDeleting( checkpoint ) }
						/>
					) ) }
				</SettingsGroup>
			) }
			{ checkpointCount > 1 && (
				<SettingsGroup title={ __( 'Storage' ) }>
					<SettingsRow
						title={ __( 'Delete all checkpoints' ) }
						description={
							storage.isSuccess
								? sprintf(
										/* translators: %s: disk space, e.g. 1.2 GB */
										__( '%s on disk' ),
										formatCheckpointSize( storage.data, locale )
								  )
								: undefined
						}
					>
						<Button onClick={ () => setDeletingAll( true ) }>{ __( 'Delete all' ) }</Button>
					</SettingsRow>
				</SettingsGroup>
			) }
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
