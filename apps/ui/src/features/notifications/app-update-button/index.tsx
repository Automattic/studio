import { IconButton, Menu } from '@studio/ds';
import { UpdateIcon } from '@studio/ds/icons';
import { useMutation } from '@tanstack/react-query';
import { __, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { useState } from 'react';
import { toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { useAppUpdateStatus, useRetryAppUpdate } from '@/data/queries/use-app-update';
import { AppUpdateDialog } from '../app-update-dialog';
import type { ReactNode } from 'react';
import styles from './style.module.css';

export function AppUpdateButton( {
	className,
	placement = 'sidebar',
	menuFallback,
}: {
	className?: string;
	menuFallback?: ReactNode;
	placement?: 'sidebar' | 'menu';
} ) {
	const connector = useConnector();
	const { data: status, isPending } = useAppUpdateStatus();
	const retry = useRetryAppUpdate();
	const [ confirmingDownload, setConfirmingDownload ] = useState( false );
	// Kept while the dialog animates closed.
	const [ confirmVersion, setConfirmVersion ] = useState< string | null >( null );
	const install = useMutation( {
		mutationFn: () => connector.installAppUpdate(),
		onError: ( error ) =>
			toast.error( __( 'Couldn’t update WordPress Studio' ), { description: error.message } ),
	} );

	if ( placement === 'menu' ) {
		if ( isPending ) return null;
		if ( status?.state !== 'ready' ) return menuFallback ?? null;
		return (
			<Menu.Item
				className={ className }
				closeOnClick={ false }
				disabled={ install.isPending }
				onClick={ () => install.mutate() }
			>
				<UpdateIcon />
				{ install.isPending ? __( 'Updating…' ) : __( 'Restart to update' ) }
			</Menu.Item>
		);
	}

	if ( ! status || status.state === 'idle' ) return null;
	const checking = status.state === 'checking' || retry.isPending;
	const downloading = status.state === 'downloading';
	const failed = status.state === 'error';
	const available = status.state === 'available';
	const expandable = ( status.state === 'ready' || available ) && ! install.isPending && ! checking;
	const label = checking
		? __( 'Checking for updates…' )
		: downloading
		? __( 'Downloading update…' )
		: failed || available
		? __( 'Download update' )
		: install.isPending
		? __( 'Updating…' )
		: __( 'Update available' );

	return (
		<>
			<IconButton
				className={ clsx( styles.sidebarButton, className ) }
				data-expandable={ expandable ? '' : undefined }
				variant="accent"
				icon={ <UpdateIcon /> }
				label={ label }
				tooltipLabel={
					expandable && status.state === 'ready'
						? status.newVersion
							? sprintf(
									/* translators: %s: the new version of Studio. */
									__( 'Update to %s' ),
									status.newVersion
							  )
							: __( 'Update available' )
						: expandable && available && status.newVersion
						? sprintf(
								/* translators: %s: the new version of Studio. */
								__( 'Download version %s' ),
								status.newVersion
						  )
						: undefined
				}
				loading={ checking || downloading || install.isPending }
				loadingMode={ checking || downloading || install.isPending ? 'replace' : 'leading' }
				onClick={ () => {
					if ( available ) {
						setConfirmVersion( status.newVersion );
						setConfirmingDownload( true );
					} else if ( failed ) retry.mutate();
					else if ( status.state === 'ready' ) install.mutate();
				} }
			>
				{ expandable ? (
					<span className={ styles.label } aria-hidden="true">
						{ available ? __( 'Download' ) : __( 'Update' ) }
					</span>
				) : null }
			</IconButton>
			<AppUpdateDialog
				open={ confirmingDownload && available }
				version={ confirmVersion }
				onClose={ () => setConfirmingDownload( false ) }
				onConfirm={ () => {
					setConfirmingDownload( false );
					retry.mutate();
				} }
			/>
		</>
	);
}
