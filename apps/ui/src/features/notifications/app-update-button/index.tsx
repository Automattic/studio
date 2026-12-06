import { IconButton, Menu } from '@studio/ds';
import { UpdateIcon } from '@studio/ds/icons';
import { useMutation } from '@tanstack/react-query';
import { __, sprintf } from '@wordpress/i18n';
import { clsx } from 'clsx';
import { toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { useAppUpdateStatus, useRetryAppUpdate } from '@/data/queries/use-app-update';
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
	const label = checking
		? __( 'Checking for updates…' )
		: downloading
		? __( 'Downloading update…' )
		: failed
		? __( 'Download update' )
		: install.isPending
		? __( 'Updating…' )
		: __( 'Update available' );

	return (
		<IconButton
			className={ clsx( styles.sidebarButton, className ) }
			data-expandable={ status.state === 'ready' && ! install.isPending ? '' : undefined }
			variant="accent"
			icon={ <UpdateIcon /> }
			label={ label }
			tooltipLabel={
				status.state === 'ready' && ! install.isPending
					? status.newVersion
						? sprintf(
								/* translators: %s: the new version of Studio. */
								__( 'Update to %s' ),
								status.newVersion
						  )
						: __( 'Update available' )
					: undefined
			}
			loading={ checking || downloading || install.isPending }
			loadingMode={ checking || downloading || install.isPending ? 'replace' : 'leading' }
			onClick={ () => {
				if ( failed ) retry.mutate();
				else if ( status.state === 'ready' ) install.mutate();
			} }
		>
			{ status.state === 'ready' && ! install.isPending ? (
				<span className={ styles.label } aria-hidden="true">
					{ __( 'Update' ) }
				</span>
			) : null }
		</IconButton>
	);
}
