import { ACCEPTED_IMPORT_FILE_TYPES } from '@studio/common/constants';
import { isSupportedBackupFilename } from '@studio/common/lib/backup-files';
import { getErrorMessage } from '@studio/common/lib/error-formatting';
import {
	AlertDialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	Button,
} from '@studio/ds';
import { DatabaseIcon, FileArchiveIcon, FileTextIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';
import { useRef, useState } from 'react';
import { toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { useImportSite } from '@/data/queries/use-import-site';
import { useSettleSync } from '@/data/queries/use-sync-site';
import { useSiteSyncActivity } from '@/data/sync-activity';
import { useConfirmOnEnter } from '@/lib/keyboard';
import { getSiteDisplayName } from '@/data/site-display-name';
import styles from './style.module.css';
import type { SiteDetails } from '@/data/core';

export const IMPORT_FILE_ACCEPT = ACCEPTED_IMPORT_FILE_TYPES.join( ',' );

// `confirming` is tracked alongside the file rather than derived from it because
// the popup stays mounted through its closing animation — dropping the file to
// close would shrink the dialog mid-fade.
interface PendingImport {
	siteId: string;
	file: File;
	confirming: boolean;
}

export function useSiteBackupImport( site: SiteDetails ) {
	const connector = useConnector();
	const importSite = useImportSite();
	const settleSync = useSettleSync();
	// Everything here is stamped with a site id, so a pending pick can't follow
	// the user to another site's surface.
	const [ pending, setPending ] = useState< PendingImport | null >( null );

	// The activity store is keyed by site and lives outside React, so progress
	// survives navigating away and shows on whichever surface renders this site.
	const activity = useSiteSyncActivity( site.id );

	const active = pending?.siteId === site.id ? pending : null;
	const isImporting = activity?.kind === 'pending' && activity.direction === 'import';

	const selectFile = ( picked?: File ) => {
		if ( ! picked ) {
			return;
		}
		// The input's `accept` filter is advisory — a drag or an "All files"
		// pick can still hand us something unsupported.
		if ( ! isSupportedBackupFilename( picked.name ) ) {
			const extension = picked.name.match( /\.[a-z0-9]{1,12}$/i )?.[ 0 ];
			toast.error(
				extension
					? sprintf(
							/* translators: %s is the selected file extension, such as .txt. */
							__( 'Can’t import %s files as backups' ),
							extension
					  )
					: __( 'Choose a supported backup file' )
			);
			return;
		}
		setPending( { siteId: site.id, file: picked, confirming: true } );
	};

	const closeDialog = () =>
		setPending( ( current ) =>
			current?.siteId === site.id ? { ...current, confirming: false } : current
		);

	const confirm = async () => {
		const file = active?.file;
		if ( ! file || isImporting ) {
			return;
		}
		const { id: siteId } = site;
		closeDialog();
		// Covers the backup's upload too, before the CLI starts reporting.
		settleSync( siteId, { kind: 'pending', direction: 'import' } );
		try {
			const backupPath = await connector.getFilePath( file );
			if ( ! backupPath ) {
				throw new Error( __( 'Unable to access the selected backup. Please try again.' ) );
			}
			// The import reports its own progress and result.
			await importSite.mutateAsync( { siteId, backupPath } ).catch( () => undefined );
		} catch ( error ) {
			settleSync( siteId, {
				kind: 'error',
				direction: 'import',
				message: getErrorMessage( error ) ?? __( 'Failed to import the backup. Please try again.' ),
			} );
		} finally {
			// Drop the File so a large backup isn't held in memory for the session.
			setPending( ( current ) => ( current?.siteId === siteId ? null : current ) );
		}
	};

	return {
		file: active?.file ?? null,
		isConfirming: active?.confirming ?? false,
		selectFile,
		cancel: closeDialog,
		confirm,
		isImporting,
	};
}

interface ImportSiteDialogProps {
	site: SiteDetails;
	file: File | null;
	open: boolean;
	onCancel: () => void;
	onConfirm: () => void;
}

export function ImportSiteDialog( {
	site,
	file,
	open,
	onCancel,
	onConfirm,
}: ImportSiteDialogProps ) {
	const extension = file?.name.split( '.' ).pop()?.toLowerCase();
	const contentImport = extension === 'xml';
	const databaseImport = extension === 'sql';
	const FileIcon = contentImport ? FileTextIcon : databaseImport ? DatabaseIcon : FileArchiveIcon;
	const confirmLabel = contentImport
		? __( 'Import' )
		: databaseImport
		? __( 'Import database' )
		: __( 'Overwrite' );
	const title = contentImport
		? /* translators: %s: local site name. */ sprintf(
				__( 'Import content into %s?' ),
				getSiteDisplayName( site.name )
		  )
		: databaseImport
		? /* translators: %s: local site name. */ sprintf(
				__( 'Import a database into %s?' ),
				getSiteDisplayName( site.name )
		  )
		: /* translators: %s: local site name. */ sprintf(
				__( 'Overwrite %s?' ),
				getSiteDisplayName( site.name )
		  );
	const handleKeyDown = useConfirmOnEnter( confirmLabel );
	const cancelRef = useRef< HTMLButtonElement >( null );

	return (
		<AlertDialog open={ open } onOpenChange={ ( next ) => ! next && onCancel() }>
			<DialogContent layout="compact" initialFocus={ cancelRef } onKeyDown={ handleKeyDown }>
				<DialogHeader>
					<DialogTitle>{ title }</DialogTitle>
					<DialogDescription>
						{ contentImport
							? __(
									'This WordPress export adds its posts, pages, terms, authors, and media to your site.'
							  )
							: databaseImport
							? __( 'This SQL file can overwrite data in the site’s database.' )
							: __( 'This backup will replace the site’s files and database.' ) }
					</DialogDescription>
				</DialogHeader>
				{ file && (
					<div className={ styles.fileRow }>
						<FileIcon aria-hidden="true" />
						<span className={ styles.fileName } title={ file.name }>
							{ file.name }
						</span>
					</div>
				) }
				<DialogFooter>
					<Button ref={ cancelRef } onClick={ onCancel }>
						{ __( 'Cancel' ) }
					</Button>
					<Button variant={ contentImport ? 'accent' : 'destructive' } onClick={ onConfirm }>
						{ confirmLabel }
					</Button>
				</DialogFooter>
			</DialogContent>
		</AlertDialog>
	);
}
