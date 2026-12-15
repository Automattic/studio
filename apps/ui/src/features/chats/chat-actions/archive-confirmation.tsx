import {
	Button,
	Checkbox,
	Dialog,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	Field,
	FieldLabel,
} from '@studio/ds';
import { __, _n, sprintf } from '@wordpress/i18n';
import { createContext, useCallback, useContext, useId, useRef, useState } from 'react';
import { useSessionsBusy } from '@/data/agent-runs/use-agent-run';
import { errorMessage, toast } from '@/data/app-messages';
import { useSaveUserPreferences, useUserPreferences } from '@/data/queries/use-user-preferences';
import type { PropsWithChildren } from 'react';

type ArchiveRequest = { sessionIds: string[]; archive: () => Promise< void > };

const ArchiveConfirmationContext = createContext< ( ( request: ArchiveRequest ) => void ) | null >(
	null
);

export function useArchiveConfirmation() {
	const requestArchive = useContext( ArchiveConfirmationContext );
	if ( ! requestArchive ) throw new Error( 'Missing ArchiveConfirmationProvider' );
	return requestArchive;
}

export function ArchiveConfirmationProvider( { children }: PropsWithChildren ) {
	const { data: preferences } = useUserPreferences();
	const savePreferences = useSaveUserPreferences();
	const [ request, setRequest ] = useState< ArchiveRequest | null >( null );
	const [ open, setOpen ] = useState( false );
	const [ skipConfirmation, setSkipConfirmation ] = useState( false );
	const cancelRef = useRef< HTMLButtonElement >( null );
	const confirmed = useRef( false );
	const checkboxId = useId();
	const archiveBlocked = useSessionsBusy( request?.sessionIds ?? [] );
	const confirmArchive = preferences?.confirmChatArchive;
	const count = request?.sessionIds.length ?? 1;

	const requestArchive = useCallback(
		( next: ArchiveRequest ) => {
			if ( confirmArchive === false ) {
				void next.archive();
				return;
			}
			setRequest( next );
			setSkipConfirmation( false );
			confirmed.current = false;
			setOpen( true );
		},
		[ confirmArchive ]
	);

	const confirm = () => {
		if ( ! request || archiveBlocked ) return;
		confirmed.current = true;
		setOpen( false );
		if ( skipConfirmation && confirmArchive !== undefined ) {
			savePreferences.mutate(
				{ confirmChatArchive: false },
				{
					onError: ( error ) =>
						toast.error( __( 'Couldn’t save the archive confirmation preference' ), {
							description: errorMessage( error ),
						} ),
				}
			);
		}
		void request.archive();
	};

	return (
		<ArchiveConfirmationContext.Provider value={ requestArchive }>
			{ children }
			<Dialog
				open={ open }
				onOpenChange={ setOpen }
				onOpenChangeComplete={ ( next ) => {
					if ( ! next ) setRequest( null );
				} }
			>
				<DialogContent
					layout="compact"
					initialFocus={ cancelRef }
					finalFocus={ () => {
						if ( ! confirmed.current ) return true;
						// The originating chat row can disappear as soon as archiving starts.
						return (
							[ ...document.querySelectorAll< HTMLElement >( '[data-sidebar-toggle]' ) ].find(
								( button ) => button.getClientRects().length > 0
							) ?? true
						);
					} }
				>
					<DialogHeader>
						<DialogTitle>
							{ count === 1
								? __( 'Archive chat?' )
								: sprintf(
										/* translators: %d: number of selected chats. */
										_n( 'Archive %d chat?', 'Archive %d chats?', count ),
										count
								  ) }
						</DialogTitle>
						<DialogDescription>
							{ _n(
								'This hides the chat from the sidebar. You can still find it in the command palette.',
								'This hides the chats from the sidebar. You can still find them in the command palette.',
								count
							) }
						</DialogDescription>
					</DialogHeader>
					{ confirmArchive !== undefined && (
						<Field orientation="horizontal">
							<Checkbox
								id={ checkboxId }
								checked={ skipConfirmation }
								onCheckedChange={ setSkipConfirmation }
							/>
							<FieldLabel htmlFor={ checkboxId } tone="muted">
								{ __( 'Don’t ask again' ) }
							</FieldLabel>
						</Field>
					) }
					{ archiveBlocked && (
						<p role="status">{ __( 'Wait for active chats to finish before archiving.' ) }</p>
					) }
					<DialogFooter>
						<DialogClose ref={ cancelRef } render={ <Button /> }>
							{ __( 'Cancel' ) }
						</DialogClose>
						<Button variant="neutral" disabled={ archiveBlocked } onClick={ confirm }>
							{ __( 'Archive' ) }
						</Button>
					</DialogFooter>
				</DialogContent>
			</Dialog>
		</ArchiveConfirmationContext.Provider>
	);
}
