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
import { useState } from 'react';
import { errorMessage } from '@/data/app-messages';
import { useRestoreServerCheckpoint, useServerCheckpoints } from '@/data/queries/use-checkpoints';
import { useUserLocale } from '@/data/queries/use-user-locale';
import { getRemoteSiteName } from '@/data/remote-site-name';
import { ConfirmDialog } from '@/features/dialogs';
import type { RemoteCheckpoint, RemoteSite, SitesProviderId } from '@studio/providers';
import type { RefObject } from 'react';

function describeContents( contents: RemoteCheckpoint[ 'contents' ], locale: string | undefined ) {
	const labels = {
		database: __( 'Database' ),
		plugins: __( 'Plugins' ),
		themes: __( 'Themes' ),
		'drop-in': __( 'Database drop-in' ),
	};
	return contents.length
		? new Intl.ListFormat( locale ).format( contents.map( ( item ) => labels[ item ] ) )
		: __( 'Nothing to restore' );
}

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
	const checkpoints = useServerCheckpoints( siteId, provider, remote.id );
	const restore = useRestoreServerCheckpoint( siteId, provider, remote.id, name );
	const [ selected, setSelected ] = useState< RemoteCheckpoint >();
	const cannotRestore = disabled || checkpoints.isFetching;
	const loadError = checkpoints.isError ? errorMessage( checkpoints.error ) : '';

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
					{ checkpoints.isSuccess && ! checkpoints.data.length && (
						<DialogDescription>
							{ __(
								'Publishing saves a checkpoint on the server. WordPress Studio keeps the last three.'
							) }
						</DialogDescription>
					) }
				</DialogHeader>
				{ checkpoints.isPending || ( checkpoints.isError && checkpoints.isFetching ) ? (
					<div role="status" aria-label={ __( 'Loading server checkpoints' ) }>
						<Skeleton />
					</div>
				) : checkpoints.isError ? (
					<Alert variant="destructive">
						<AlertTitle>{ __( 'Couldn’t load server checkpoints' ) }</AlertTitle>
						{ loadError && <AlertDescription>{ loadError }</AlertDescription> }
						<AlertActions>
							<Button onClick={ () => void checkpoints.refetch() }>{ __( 'Try again' ) }</Button>
						</AlertActions>
					</Alert>
				) : (
					!! checkpoints.data.length && (
						<FieldGroup variant="settings">
							{ checkpoints.data.map( ( checkpoint ) => (
								<Field
									key={ checkpoint.id }
									orientation={ checkpoint.unknownOrigin ? 'vertical' : 'horizontal' }
								>
									<FieldContent>
										<FieldTitle>
											<time dateTime={ checkpoint.createdAt }>
												{ new Date( checkpoint.createdAt ).toLocaleString( locale, {
													dateStyle: 'medium',
													timeStyle: 'short',
												} ) }
											</time>
										</FieldTitle>
										<FieldDescription>
											{ describeContents( checkpoint.contents, locale ) }
										</FieldDescription>
										{ checkpoint.unknownOrigin && (
											<FieldDescription>
												{ __(
													'WordPress Studio can’t verify which site this checkpoint belongs to.'
												) }
											</FieldDescription>
										) }
									</FieldContent>
									{ ! checkpoint.unknownOrigin && !! checkpoint.contents.length && (
										<Button disabled={ cannotRestore } onClick={ () => setSelected( checkpoint ) }>
											{ __( 'Restore' ) }
										</Button>
									) }
								</Field>
							) ) }
						</FieldGroup>
					)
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
							/* translators: %s: the parts of the site in the checkpoint, such as database, plugins and themes */
							__(
								'This replaces the saved parts of the live site: %s. WordPress Studio saves their current state as a server checkpoint first. Uploads and anything publishing added stay.'
							),
							describeContents( selected.contents, locale )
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
