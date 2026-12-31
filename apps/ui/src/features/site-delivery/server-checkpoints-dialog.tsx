import {
	Alert,
	AlertActions,
	AlertDescription,
	AlertTitle,
	Button,
	Dialog,
	DialogContent,
	DialogDescription,
	DialogHeader,
	DialogTitle,
	Field,
	FieldContent,
	FieldDescription,
	FieldGroup,
	FieldTitle,
	Skeleton,
} from '@studio/ds';
import { __, sprintf } from '@wordpress/i18n';
import { useEffect, useId, useRef, useState } from 'react';
import {
	serverCheckpointErrorDescription,
	useRestoreServerCheckpoint,
	useServerCheckpoints,
} from '@/data/queries/use-checkpoints';
import { useUserLocale } from '@/data/queries/use-user-locale';
import { getRemoteSiteName } from '@/data/remote-site-name';
import { ConfirmDialog } from '@/features/dialogs';
import styles from './server-checkpoints-dialog.module.css';
import type { RemoteCheckpoint, RemoteSite, SitesProviderId } from '@studio/providers';
import type { RefObject } from 'react';

// As they read inside a sentence, such as "database, plugins, and themes".
function listContents( { contents }: RemoteCheckpoint, locale: string | undefined ) {
	const labels = {
		database: __( 'database' ),
		plugins: __( 'plugins' ),
		themes: __( 'themes' ),
		'drop-in': __( 'database drop-in' ),
	};
	return new Intl.ListFormat( locale ).format( contents.map( ( item ) => labels[ item ] ) );
}

function describeContents( checkpoint: RemoteCheckpoint, locale: string | undefined ) {
	const text = listContents( checkpoint, locale ) || __( 'nothing to restore' );
	return text.charAt( 0 ).toLocaleUpperCase( locale ) + text.slice( 1 );
}

function formatSavedAt( { createdAt }: RemoteCheckpoint, locale: string | undefined ) {
	return new Date( createdAt ).toLocaleString( locale, {
		dateStyle: 'medium',
		timeStyle: 'short',
	} );
}

function describeOrigin( { savedBefore }: RemoteCheckpoint ) {
	switch ( savedBefore ) {
		case 'push':
			return __( 'Before publish' );
		case 'restore':
			return __( 'Before restore' );
	}
}

function LoadingRows() {
	return (
		<div role="status" aria-label={ __( 'Loading server checkpoints' ) }>
			<FieldGroup variant="settings" aria-hidden="true">
				{ [ 1, 2, 3 ].map( ( row ) => (
					<Field key={ row }>
						<FieldContent>
							<Skeleton className={ styles.skeletonTitle } />
							<Skeleton className={ styles.skeletonDetails } />
						</FieldContent>
					</Field>
				) ) }
			</FieldGroup>
		</div>
	);
}

function CheckpointRow( {
	checkpoint,
	disabled,
	restoring,
	onRestore,
}: {
	checkpoint: RemoteCheckpoint;
	disabled: boolean;
	restoring: boolean;
	onRestore: () => void;
} ) {
	const id = useId();
	const locale = useUserLocale();
	const origin = describeOrigin( checkpoint );
	const savedAt = (
		<time dateTime={ checkpoint.createdAt }>{ formatSavedAt( checkpoint, locale ) }</time>
	);
	const contents = describeContents( checkpoint, locale );
	return (
		<Field orientation={ checkpoint.unknownOrigin ? 'vertical' : 'horizontal' }>
			<FieldContent>
				<FieldTitle id={ `${ id }-title` }>{ origin ?? savedAt }</FieldTitle>
				<FieldDescription id={ `${ id }-details` }>
					{ origin ? (
						<>
							{ savedAt } · { contents }
						</>
					) : (
						contents
					) }
				</FieldDescription>
				{ checkpoint.unknownOrigin && (
					<FieldDescription>
						{ __( 'WordPress Studio can’t verify which site this checkpoint belongs to.' ) }
					</FieldDescription>
				) }
			</FieldContent>
			{ ! checkpoint.unknownOrigin && !! checkpoint.contents.length && (
				<Button
					aria-describedby={ `${ id }-title ${ id }-details` }
					disabled={ disabled }
					// The button that opened the confirmation gets focus back, and starting the restore
					// disables it.
					focusableWhenDisabled
					loading={ restoring }
					loadingMode="replace"
					onClick={ onRestore }
				>
					{ __( 'Restore' ) }
				</Button>
			) }
		</Field>
	);
}

/** Lists what publishing replaced on a live site, and restores it. */
export function ServerCheckpointsDialog( {
	siteId,
	provider,
	remote,
	disabled,
	returnFocus,
	onClose,
}: {
	siteId: string;
	provider: SitesProviderId;
	remote: RemoteSite;
	disabled: boolean;
	returnFocus: RefObject< HTMLButtonElement | null >;
	onClose: () => void;
} ) {
	const locale = useUserLocale();
	const name = getRemoteSiteName( remote );
	const mounted = useRef( false );
	useEffect( () => {
		mounted.current = true;
		return () => {
			mounted.current = false;
		};
	}, [] );
	const checkpoints = useServerCheckpoints( siteId, provider, remote.id );
	const restore = useRestoreServerCheckpoint(
		siteId,
		provider,
		remote.id,
		name,
		() => mounted.current
	);
	const [ selected, setSelected ] = useState< RemoteCheckpoint >();
	const cannotRestore = disabled || checkpoints.isFetching;
	const loadError = serverCheckpointErrorDescription( checkpoints.error );
	const restoreError = serverCheckpointErrorDescription( restore.error );

	return (
		<Dialog open onOpenChange={ ( open ) => ! open && onClose() }>
			<DialogContent layout="compact" finalFocus={ returnFocus }>
				<DialogHeader>
					<DialogTitle>
						{ sprintf(
							/* translators: %s: live site name */ __( 'Server checkpoints for %s' ),
							name
						) }
					</DialogTitle>
					<DialogDescription>
						{ __(
							'Before each publish, WordPress Studio saves what it replaces. It keeps the last three, and one a day for a week if there’s room.'
						) }
					</DialogDescription>
				</DialogHeader>
				{ restore.isError && (
					<Alert variant="destructive">
						<AlertTitle>{ __( 'Couldn’t restore the checkpoint' ) }</AlertTitle>
						{ restoreError && <AlertDescription>{ restoreError }</AlertDescription> }
					</Alert>
				) }
				{ checkpoints.isPending || ( checkpoints.isError && checkpoints.isFetching ) ? (
					<LoadingRows />
				) : checkpoints.isError ? (
					<Alert variant="destructive">
						<AlertTitle>{ __( 'Couldn’t load server checkpoints' ) }</AlertTitle>
						{ loadError && <AlertDescription>{ loadError }</AlertDescription> }
						<AlertActions>
							<Button onClick={ () => void checkpoints.refetch() }>{ __( 'Try again' ) }</Button>
						</AlertActions>
					</Alert>
				) : ! checkpoints.data.length ? (
					<p>{ __( 'No server checkpoints yet.' ) }</p>
				) : (
					<FieldGroup variant="settings">
						{ checkpoints.data.map( ( checkpoint ) => (
							<CheckpointRow
								key={ checkpoint.id }
								checkpoint={ checkpoint }
								disabled={ cannotRestore }
								restoring={ restore.isPending && restore.variables === checkpoint.id }
								onRestore={ () => setSelected( checkpoint ) }
							/>
						) ) }
					</FieldGroup>
				) }
				{ selected && (
					<ConfirmDialog
						open
						closeFirst
						disabled={ cannotRestore }
						title={ sprintf(
							/* translators: %s: live site name */ __( 'Restore a checkpoint on %s?' ),
							name
						) }
						description={ sprintf(
							/* translators: 1: parts of a site, such as "database, plugins, and themes", 2: a date and time */
							__(
								'This puts back the live site’s %1$s from %2$s. WordPress Studio saves what it replaces as a server checkpoint first. Uploads and anything publishing added stay.'
							),
							listContents( selected, locale ),
							formatSavedAt( selected, locale )
						) }
						confirmLabel={ __( 'Restore checkpoint' ) }
						onConfirm={ () => restore.mutateAsync( selected.id ) }
						onClose={ () => setSelected( undefined ) }
					/>
				) }
			</DialogContent>
		</Dialog>
	);
}
