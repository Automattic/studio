import {
	AlertDialog,
	Button,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	FieldError,
} from '@studio/ds';
import { __ } from '@wordpress/i18n';
import { useRef } from 'react';
import { toast } from '@/data/app-messages';
import { useLogout } from '@/data/queries/use-auth-user';
import type { ComponentProps } from 'react';

export function LogoutDialog( {
	open,
	onOpenChange,
	finalFocus,
	onLoggedOut,
}: {
	open: boolean;
	onOpenChange: ( open: boolean ) => void;
	finalFocus?: ComponentProps< typeof DialogContent >[ 'finalFocus' ];
	onLoggedOut?: () => void;
} ) {
	const logout = useLogout();
	const cancel = useRef< HTMLButtonElement >( null );
	const dismissed = useRef( false );
	return (
		<AlertDialog
			open={ open }
			onOpenChange={ ( next ) => {
				dismissed.current = ! next;
				if ( ! logout.isPending ) logout.reset();
				onOpenChange( next );
			} }
		>
			<DialogContent layout="compact" initialFocus={ cancel } finalFocus={ finalFocus }>
				<DialogHeader>
					<DialogTitle>{ __( 'Log out of WordPress.com?' ) }</DialogTitle>
					<DialogDescription>
						{ __(
							'You’ll need to log in again to use WordPress.com features in WordPress Studio.'
						) }
					</DialogDescription>
				</DialogHeader>
				{ logout.isError && (
					<FieldError>{ logout.error.message || __( 'Could not log out' ) }</FieldError>
				) }
				<DialogFooter>
					<DialogClose render={ <Button ref={ cancel } disabled={ logout.isPending } /> }>
						{ __( 'Cancel' ) }
					</DialogClose>
					<Button
						variant="neutral"
						loading={ logout.isPending }
						disabled={ logout.isPending }
						onClick={ () => {
							dismissed.current = false;
							logout.mutate( undefined, {
								onSuccess: () => {
									if ( ! dismissed.current ) onLoggedOut?.();
									onOpenChange( false );
								},
								onError: ( error ) => {
									if ( ! dismissed.current ) return;
									toast.error( __( 'Could not log out' ), { description: error.message } );
									logout.reset();
								},
							} );
						} }
					>
						{ __( 'Log out' ) }
					</Button>
				</DialogFooter>
			</DialogContent>
		</AlertDialog>
	);
}
