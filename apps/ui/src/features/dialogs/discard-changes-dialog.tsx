import {
	AlertDialog,
	Button,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from '@studio/ds';
import { __ } from '@wordpress/i18n';
import { useRef } from 'react';

export function DiscardChangesDialog( {
	open,
	onOpenChange,
	onDiscard,
}: {
	open: boolean;
	onOpenChange: ( open: boolean ) => void;
	onDiscard: () => void;
} ) {
	const cancel = useRef< HTMLButtonElement >( null );
	return (
		<AlertDialog open={ open } onOpenChange={ onOpenChange }>
			<DialogContent layout="confirmation" initialFocus={ cancel }>
				<DialogHeader>
					<DialogTitle>{ __( 'Discard changes?' ) }</DialogTitle>
					<DialogDescription>{ __( 'Your unsaved changes will be lost.' ) }</DialogDescription>
				</DialogHeader>
				<DialogFooter>
					<Button ref={ cancel } onClick={ () => onOpenChange( false ) }>
						{ __( 'Cancel' ) }
					</Button>
					<Button variant="destructive" onClick={ onDiscard }>
						{ __( 'Discard changes' ) }
					</Button>
				</DialogFooter>
			</DialogContent>
		</AlertDialog>
	);
}
