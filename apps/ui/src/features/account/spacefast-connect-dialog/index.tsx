import {
	Button,
	Dialog,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
	FieldError,
	Skeleton,
	VisuallyHidden,
} from '@studio/ds';
import { useOffline } from '@studio/ds/hooks';
import { CheckIcon, DuplicateIcon } from '@studio/ds/icons';
import { __, sprintf } from '@wordpress/i18n';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { errorMessage, toast } from '@/data/app-messages';
import { useConnector } from '@/data/core';
import { useCopyText } from '@/data/host/use-copy-text';
import styles from './style.module.css';
import type { PendingConnect, ProviderId } from '@studio/providers';

function SignInCode( { code }: { code: string } ) {
	const codeId = useId();
	const { copied, feedbackSequence, copy } = useCopyText( code );
	const Icon = copied ? CheckIcon : DuplicateIcon;
	return (
		<>
			<Button
				className={ styles.codePanel }
				aria-label={ __( 'Copy code' ) }
				aria-describedby={ codeId }
				onClick={ copy }
			>
				<code className={ styles.code } id={ codeId }>
					{ code }
				</code>
				<Icon className={ styles.copyIcon } aria-hidden="true" />
			</Button>
			<VisuallyHidden role="status" aria-live="polite">
				{ copied && <span key={ feedbackSequence }>{ __( 'Copied' ) }</span> }
			</VisuallyHidden>
		</>
	);
}

export function ProviderConnectDialog( {
	provider = 'spacefast',
	service = 'Spacefast',
	purpose,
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
	purpose?: string;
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
	const loadingCode = ! explicitCancel && isPending && ! url && ! error;
	const compactLayout = ( !! code || loadingCode ) && ! error && ! explicitCancel;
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

	const instructions =
		code || loadingCode
			? autoOpen || purpose
				? __( 'Make sure the codes match in your browser, then approve the connection.' )
				: __(
						'Open the sign-in page in your browser. Make sure the codes match, then approve the connection.'
				  )
			: provider === 'openai'
			? __( 'Sign in to ChatGPT in your browser, then return to WordPress Studio.' )
			: __( 'Approve the connection in your browser.' );
	return (
		<Dialog open={ open } onOpenChange={ ( isOpen ) => ! isOpen && onClose() }>
			<DialogContent layout={ compactLayout ? 'compact' : undefined } finalFocus={ false }>
				<DialogHeader>
					<DialogTitle>{ sprintf( __( 'Connect to %s' ), service ) }</DialogTitle>
					{ ( purpose || url || loadingCode ) && (
						<DialogDescription>
							{ [ purpose, url || loadingCode ? instructions : undefined ]
								.filter( Boolean )
								.join( ' ' ) }
						</DialogDescription>
					) }
				</DialogHeader>
				{ error ? (
					<FieldError>{ error }</FieldError>
				) : code ? (
					<SignInCode key={ code } code={ code } />
				) : loadingCode ? (
					<>
						<Button
							className={ styles.codePanel }
							disabled
							disabledAppearance="outline"
							aria-hidden="true"
						>
							<Skeleton className={ `${ styles.code } ${ styles.codeSkeleton }` } />
						</Button>
						<VisuallyHidden role="status">{ __( 'Getting your sign-in code…' ) }</VisuallyHidden>
					</>
				) : isPending && ! url ? (
					<div role="status">
						{ explicitCancel ? __( 'Preparing sign-in…' ) : __( 'Getting your sign-in code…' ) }
					</div>
				) : null }
				{ url && ! error && waiting && (
					<VisuallyHidden role="status">{ __( 'Waiting for approval…' ) }</VisuallyHidden>
				) }
				{ url || error || explicitCancel || loadingCode ? (
					<DialogFooter>
						{ explicitCancel && (
							<Button variant="outline" onClick={ onClose }>
								{ __( 'Cancel' ) }
							</Button>
						) }
						{ ( url || loadingCode ) && ! error ? (
							<Button
								variant="neutral"
								size={ explicitCancel ? undefined : 'xl' }
								className={ explicitCancel ? undefined : styles.continueButton }
								disabled={ offline || loadingCode }
								onClick={ () => pending && openSignIn( pending ) }
							>
								{ explicitCancel
									? waiting
										? __( 'Retry' )
										: sprintf( __( 'Continue to %s' ), service )
									: provider === 'github-copilot'
									? __( 'Continue on GitHub' )
									: provider === 'xai'
									? __( 'Continue to Grok Build' )
									: __( 'Continue on Spacefast' ) }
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
