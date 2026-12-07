import {
	Button,
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	FieldError,
} from '@studio/ds';
import { useOffline } from '@studio/ds/hooks';
import { CheckIcon, DuplicateIcon, ExternalLinkIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';

import { useCallback, useEffect, useRef, useState } from 'react';
import { errorMessage, toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { useCopyText } from '@/data/host/use-copy-text';
import type { PendingConnect, ProviderId } from '@studio/providers';

function SignInCode( { code }: { code: string } ) {
	const { copied, copy } = useCopyText( code );
	return (
		<div>
			<code>{ code }</code>{ ' ' }
			<Button onClick={ copy }>
				{ copied ? <CheckIcon /> : <DuplicateIcon /> }
				<span aria-live="polite">{ copied ? __( 'Copied' ) : __( 'Copy code' ) }</span>
			</Button>
		</div>
	);
}

export function ProviderConnectDialog( {
	provider = 'spacefast',
	service = 'Spacefast',
	onBrowserOpened,
	explicitCancel = false,
	open,
	autoOpen = false,
	pending,
	isPending,
	error,
	onRetry,
	onClose,
}: {
	provider?: ProviderId;
	service?: string;
	onBrowserOpened?: () => void;
	explicitCancel?: boolean;
	open: boolean;
	autoOpen?: boolean;
	pending: PendingConnect | null;
	isPending: boolean;
	error?: string;
	onRetry: () => void;
	onClose: () => void;
} ) {
	const connector = useConnector();
	const offline = useOffline();
	const [ opened, setOpened ] = useState< PendingConnect | null >( null );
	const attempted = useRef< PendingConnect | null >( null );
	const code = pending?.code;
	const url = pending?.url;
	const waiting = !! pending && pending === opened;
	const openSignIn = useCallback(
		( attempt: PendingConnect ) => {
			void connector
				.openExternalUrl( attempt.url )
				.then( () => {
					setOpened( attempt );
					onBrowserOpened?.();
				} )
				.catch( ( openError ) => {
					toast.error( sprintf( __( 'Could not open %s' ), service ), {
						description: errorMessage( openError ),
					} );
				} );
		},
		[ connector, onBrowserOpened, service ]
	);
	useEffect( () => {
		if ( ! open || ! pending ) {
			attempted.current = null;
			return;
		}
		if ( ! autoOpen || offline || attempted.current === pending ) return;
		attempted.current = pending;
		openSignIn( pending );
	}, [ open, autoOpen, pending, offline, openSignIn ] );

	return (
		<Dialog open={ open } onOpenChange={ ( isOpen ) => ! isOpen && onClose() }>
			<DialogContent finalFocus={ false }>
				<DialogHeader>
					<DialogTitle>{ sprintf( __( 'Connect to %s' ), service ) }</DialogTitle>
					{ url ? (
						<DialogDescription>
							{ code
								? autoOpen
									? __( 'Make sure the codes match in your browser, then approve the connection.' )
									: __(
											'Open the sign-in page in your browser. Make sure the codes match, then approve the connection.'
									  )
								: provider === 'openai'
								? __( 'Sign in to ChatGPT in your browser, then return to WordPress Studio.' )
								: __( 'Approve the connection in your browser.' ) }
						</DialogDescription>
					) : null }
				</DialogHeader>
				{ error ? (
					<FieldError>{ error }</FieldError>
				) : code ? (
					<SignInCode key={ code } code={ code } />
				) : isPending && ! url ? (
					<div role="status">
						{ explicitCancel ? __( 'Preparing sign-in…' ) : __( 'Getting your sign-in code…' ) }
					</div>
				) : null }
				{ url && ! error && waiting && <div role="status">{ __( 'Waiting for approval…' ) }</div> }
				{ url || error || explicitCancel ? (
					<DialogFooter>
						{ explicitCancel && (
							<Button variant="outline" onClick={ onClose }>
								{ __( 'Cancel' ) }
							</Button>
						) }
						{ url && ! error ? (
							<Button
								variant="neutral"
								disabled={ offline }
								onClick={ () => pending && openSignIn( pending ) }
							>
								{ explicitCancel
									? waiting
										? __( 'Reopen sign-in page' )
										: sprintf( __( 'Continue to %s' ), service )
									: __( 'Open Spacefast' ) }
								<ExternalLinkIcon data-icon="inline-end" />
							</Button>
						) : error ? (
							<Button variant="neutral" disabled={ offline } onClick={ onRetry }>
								{ __( 'Try again' ) }
							</Button>
						) : null }
					</DialogFooter>
				) : null }
			</DialogContent>
		</Dialog>
	);
}

export function SpacefastConnectDialog( props: Parameters< typeof ProviderConnectDialog >[ 0 ] ) {
	return <ProviderConnectDialog { ...props } />;
}
