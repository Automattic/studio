import {
	Alert,
	AlertDescription,
	AlertTitle,
	AlertDialog,
	Button,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from '@studio/ds';
import { useMutation } from '@tanstack/react-query';
import { __ } from '@wordpress/i18n';
import { useRef, useState, type RefObject } from 'react';
import { errorMessage } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { useAuthUser } from '@/data/queries/use-auth-user';
import { SettingsGroup, SettingsRow } from './rows';

// The data a host's own service keeps for the user, where it offers to export and delete it.
export function AccountDataSection() {
	const connector = useConnector();
	const { data: user } = useAuthUser();
	const exportData = useMutation( { mutationFn: async () => connector.exportAccountData?.() } );
	const [ confirming, setConfirming ] = useState( false );
	const deleteButton = useRef< HTMLButtonElement >( null );
	if ( ! user || ! connector.exportAccountData || ! connector.deleteAccountData ) {
		return null;
	}
	return (
		<SettingsGroup title={ __( 'Your data' ) }>
			<SettingsRow
				settingId="export-account-data"
				showCopyLink={ false }
				title={ __( 'Export your data' ) }
				description={ __( 'Download your chats, settings, and images as a JSON file.' ) }
				error={ exportData.isError ? __( 'Couldn’t export your data. Try again.' ) : undefined }
			>
				<Button
					loadingMode="replace"
					loading={ exportData.isPending }
					onClick={ () => exportData.mutate() }
				>
					{ __( 'Export' ) }
				</Button>
			</SettingsRow>
			<SettingsRow
				settingId="delete-account-data"
				showCopyLink={ false }
				title={ __( 'Delete your data' ) }
				description={ __(
					'Remove your chats, settings, and images from WordPress Studio. Your WordPress.com sites stay as they are.'
				) }
			>
				<Button ref={ deleteButton } onClick={ () => setConfirming( true ) }>
					{ __( 'Delete…' ) }
				</Button>
			</SettingsRow>
			<DeleteAccountDataDialog
				open={ confirming }
				onClose={ () => setConfirming( false ) }
				onDelete={ async () => connector.deleteAccountData?.() }
				finalFocus={ deleteButton }
			/>
		</SettingsGroup>
	);
}

function DeleteAccountDataDialog( {
	open,
	onClose,
	onDelete,
	finalFocus,
}: {
	open: boolean;
	onClose: () => void;
	onDelete: () => Promise< void >;
	finalFocus: RefObject< HTMLButtonElement | null >;
} ) {
	const cancel = useRef< HTMLButtonElement >( null );
	// The app reloads once the data is gone.
	const remove = useMutation( { mutationFn: onDelete } );
	return (
		<AlertDialog
			open={ open }
			onOpenChange={ ( next ) => {
				if ( ! next ) {
					remove.reset();
					onClose();
				}
			} }
		>
			<DialogContent layout="compact" initialFocus={ cancel } finalFocus={ finalFocus }>
				<DialogHeader>
					<DialogTitle>{ __( 'Delete your data?' ) }</DialogTitle>
					<DialogDescription>
						{ __(
							'This permanently removes your chats, settings, and images from WordPress Studio on all your devices. Your WordPress.com sites stay as they are.'
						) }
					</DialogDescription>
				</DialogHeader>
				{ remove.isError && (
					<Alert variant="destructive">
						<AlertTitle>{ __( 'Couldn’t delete your data' ) }</AlertTitle>
						<AlertDescription>{ errorMessage( remove.error ) }</AlertDescription>
					</Alert>
				) }
				<DialogFooter>
					<Button ref={ cancel } disabled={ remove.isPending } onClick={ onClose }>
						{ __( 'Cancel' ) }
					</Button>
					<Button
						variant="destructive"
						loadingMode="replace"
						loading={ remove.isPending }
						onClick={ () => remove.mutate() }
					>
						{ __( 'Delete' ) }
					</Button>
				</DialogFooter>
			</DialogContent>
		</AlertDialog>
	);
}
