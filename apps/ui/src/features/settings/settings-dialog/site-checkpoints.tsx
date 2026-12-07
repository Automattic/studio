import { Button, IconButton } from '@studio/ds';
import { TrashIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { useState } from 'react';
import { useCheckpoints, useSetSiteCheckpointsEnabled } from '@/data/queries/use-checkpoints';
import { useUserLocale } from '@/data/queries/use-user-locale';
import { useUserPreferences } from '@/data/queries/use-user-preferences';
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
	SettingsSelect,
} from '@/features/settings/settings-view/rows';
import styles from './style.module.css';
import type { Checkpoint, SiteDetails } from '@/data/core';

type Setting = 'app' | 'on' | 'off';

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
	const { origin } = checkpoint;
	const details = [
		new Date( checkpoint.createdAt ).toLocaleString( locale, {
			dateStyle: 'medium',
			timeStyle: 'short',
		} ),
		sprintf(
			/* translators: %s: disk space, e.g. 12 kB */
			__( 'Deleting it frees %s' ),
			formatCheckpointSize( checkpoint.frees, locale )
		),
		// Last, as it can be as long as a prompt. An untitled chat is named by its first prompt.
		origin.kind === 'prompt' && origin.chatTitle !== origin.prompt ? origin.chatTitle : undefined,
	]
		.filter( Boolean )
		.join( ' · ' );
	return (
		<SettingsRow
			title={ describeCheckpoint( checkpoint ) }
			clampTitle
			description={
				<span className={ styles.checkpointDetails } title={ details }>
					{ details }
				</span>
			}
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

/** A site's checkpoints: whether it saves them automatically, and those it has. */
export function SiteCheckpoints( { site }: { site: SiteDetails } ) {
	const checkpoints = useCheckpoints( site.id );
	const { data: preferences } = useUserPreferences();
	const setEnabled = useSetSiteCheckpointsEnabled( site.id );
	const [ saving, setSaving ] = useState( false );
	const [ restoring, setRestoring ] = useState< Checkpoint | null >( null );
	const [ deleting, setDeleting ] = useState< Checkpoint | null >( null );
	const [ deletingAll, setDeletingAll ] = useState( false );
	let setting: Setting = 'app';
	if ( site.checkpointsEnabled !== undefined ) {
		setting = site.checkpointsEnabled ? 'on' : 'off';
	}
	return (
		<div className={ styles.sections }>
			<SettingsGroup
				title={ __( 'Checkpoints' ) }
				description={ __(
					'A checkpoint saves the site’s files and database, so you can restore them later.'
				) }
			>
				<SettingsRow
					settingId="site-checkpoints-enabled"
					title={ __( 'Save checkpoints automatically' ) }
					description={ __( 'Before each chat message, pull and import on this site.' ) }
				>
					<SettingsSelect< Setting >
						label={ __( 'Save checkpoints automatically' ) }
						value={ setting }
						disabled={ setEnabled.isPending }
						options={ [
							{
								value: 'app',
								label:
									preferences?.checkpointsEnabled === false
										? __( 'Use app setting (Off)' )
										: __( 'Use app setting (On)' ),
							},
							{ value: 'on', label: __( 'On' ) },
							{ value: 'off', label: __( 'Off' ) },
						] }
						onChange={ ( next ) => setEnabled.mutate( next === 'app' ? null : next === 'on' ) }
					/>
				</SettingsRow>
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
						description={ __( 'Including the ones you saved yourself.' ) }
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
