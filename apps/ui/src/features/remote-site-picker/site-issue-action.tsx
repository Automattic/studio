import { TRACKS_EVENTS, type TracksEventName } from '@studio/common/lib/record-tracks-event';
import { getSyncSiteTracksProps } from '@studio/common/lib/sync/sync-type';
import {
	Alert,
	AlertDescription,
	AlertDialog,
	AlertTitle,
	Button,
	DialogClose,
	DialogContent,
	DialogDescription,
	DialogFooter,
	DialogHeader,
	DialogTitle,
} from '@studio/ds';
import { ExternalLinkIcon } from '@studio/ds/icons';
import { getProviderSites } from '@studio/providers';
import { useQueryClient } from '@tanstack/react-query';
import { __, sprintf } from '@wordpress/i18n';
import { useEffect, useRef, useState } from 'react';
import { useConnector } from '@/data/core';
import { accountSitesQuery } from '@/data/queries/use-remote-sites';
import { getRemoteSiteName } from '@/data/remote-site-name';
import type {
	ProviderSites,
	SiteActivationResult,
	SiteLink,
	SitesProviderId,
} from '@studio/providers';

type Eligibility = Extract< SiteActivationResult, { step: 'eligibility' } >;
type State =
	| { phase: 'checking' | 'transferring' | 'waiting' }
	| { phase: 'confirm'; warnings: Eligibility[ 'warnings' ] }
	| { phase: 'failed'; messages: string[] };

const POLL_INTERVAL = 5_000;
// The transfer itself takes about a minute, but WordPress.com can take several more
// minutes to report the owner's permissions on the transferred site.
const ACTIVATION_TIMEOUT = 10 * 60_000;

function plainText( html: string ): string {
	// Parse in an inert template, then render only text, never the returned markup.
	const template = document.createElement( 'template' );
	template.innerHTML = html;
	return template.content.textContent ?? '';
}

export function SiteIssueAction( {
	provider,
	site,
	issue,
	action,
	className,
	disabled,
	localSiteId,
}: {
	provider: SitesProviderId;
	site: ProviderSites[ SitesProviderId ];
	issue?: string | null;
	action?: SiteLink;
	className?: string;
	disabled?: boolean;
	localSiteId?: string;
} ) {
	const connector = useConnector();
	const client = useQueryClient();
	const activation = getProviderSites( provider ).activation;
	const [ state, setState ] = useState< State >();
	const [ fallback, setFallback ] = useState< SiteLink >();
	// Once WordPress.com reports the transfer complete, the listed issue and its link are stale.
	const [ transferred, setTransferred ] = useState( false );
	const operation = useRef< AbortController | null >( null );
	const trigger = useRef< HTMLButtonElement >( null );
	const cancel = useRef< HTMLButtonElement >( null );
	useEffect( () => () => operation.current?.abort(), [] );

	const track = ( event: TracksEventName ) =>
		void connector.trackEvent( event, getSyncSiteTracksProps( site, provider ), localSiteId );
	const fail = ( messages: string[] ) => {
		setState( { phase: 'failed', messages } );
		track( TRACKS_EVENTS.SYNC_HOSTING_FAILED );
	};

	async function checkEligibility() {
		if ( operation.current ) return;
		const controller = new AbortController();
		operation.current = controller;
		setFallback( action );
		setState( { phase: 'checking' } );
		try {
			const result = await connector.activateRemoteSite( provider, site.id, 'eligibility' );
			if ( controller.signal.aborted ) return;
			if ( result.step !== 'eligibility' ) throw new Error( 'Unexpected activation response.' );
			if ( ! result.eligible || result.errors.length ) {
				fail(
					result.errors.length
						? result.errors
						: [ __( 'This site is not eligible for hosting activation.' ) ]
				);
				return;
			}
			setState( { phase: 'confirm', warnings: result.warnings } );
			track( TRACKS_EVENTS.SYNC_HOSTING_CONFIRM_SHOWN );
		} catch {
			if ( ! controller.signal.aborted ) fail( [ __( 'Could not check hosting eligibility.' ) ] );
		} finally {
			operation.current = null;
		}
	}

	async function enableHosting() {
		if ( ! activation || operation.current ) return;
		const controller = new AbortController();
		const { signal } = controller;
		operation.current = controller;
		setState( { phase: 'transferring' } );
		track( TRACKS_EVENTS.SYNC_HOSTING_STARTED );
		let transferred = false;
		const timeout = setTimeout( () => {
			controller.abort();
			fail( [
				transferred
					? __(
							'Hosting is enabled. WordPress.com is still finishing setup, which can take a few more minutes. Refresh the list to check again.'
					  )
					: __(
							'This site is taking longer than expected to become ready. Check its status on WordPress.com, then refresh the list.'
					  ),
			] );
		}, ACTIVATION_TIMEOUT );
		signal.addEventListener( 'abort', () => clearTimeout( timeout ), { once: true } );

		try {
			const started = await connector.activateRemoteSite( provider, site.id, 'initiate' );
			if ( started.step !== 'initiate' ) throw new Error( 'Unexpected activation response.' );
			while ( ! signal.aborted ) {
				if ( ! transferred ) {
					const result = await connector.activateRemoteSite( provider, site.id, 'status' );
					if ( signal.aborted ) return;
					if ( result.step !== 'status' || result.status === 'failed' ) {
						throw new Error( 'Hosting transfer failed.' );
					}
					transferred = result.status === 'completed';
					if ( transferred ) {
						setTransferred( true );
						setState( { phase: 'waiting' } );
					}
				}
				if ( transferred ) {
					// Keep the progress card in place while permissions propagate. Only publish
					// the fresh list to the picker when the site is ready to use.
					const query = accountSitesQuery( connector, provider );
					const sites = await query.queryFn();
					if ( signal.aborted ) return;
					if ( sites.some( ( entry ) => entry.id === site.id && activation.ready( entry ) ) ) {
						await client.cancelQueries( { queryKey: query.queryKey, exact: true } );
						if ( signal.aborted ) return;
						track( TRACKS_EVENTS.SYNC_HOSTING_COMPLETED );
						setState( undefined );
						client.setQueryData( query.queryKey, sites );
						return;
					}
				}
				await new Promise( ( resolve ) => setTimeout( resolve, POLL_INTERVAL ) );
			}
		} catch {
			if ( ! signal.aborted )
				fail( [
					__(
						'Could not finish enabling hosting. Check the site on WordPress.com, then refresh the list.'
					),
				] );
		} finally {
			clearTimeout( timeout );
			operation.current = null;
		}
	}

	const warnings = state?.phase === 'confirm' ? state.warnings : [];
	const link = transferred ? undefined : state?.phase === 'failed' ? fallback : action;
	const canActivate =
		! transferred &&
		state?.phase !== 'failed' &&
		connector.capabilities.siteActivation &&
		activation?.available( site );
	const progress =
		state?.phase === 'transferring'
			? __( 'Enabling hosting…' )
			: state?.phase === 'waiting'
			? __( 'Hosting enabled. Waiting for the site to be ready…' )
			: null;

	return (
		<>
			{ issue && ! progress && ! transferred && <p>{ issue }</p> }
			{ progress && <p role="status">{ progress }</p> }
			{ state?.phase === 'failed' && (
				<Alert variant={ transferred ? 'info' : 'destructive' }>
					{ state.messages.map( ( message, index ) => (
						<AlertDescription key={ index }>{ plainText( message ) }</AlertDescription>
					) ) }
				</Alert>
			) }
			{ ! progress &&
			( canActivate || state?.phase === 'checking' || state?.phase === 'confirm' ) ? (
				<Button
					ref={ trigger }
					type="button"
					variant="inline-accent"
					className={ className }
					disabled={ disabled }
					loading={ state?.phase === 'checking' }
					onClick={ () => void checkEligibility() }
				>
					{ __( 'Enable hosting' ) }
				</Button>
			) : (
				! progress &&
				link && (
					<Button
						type="button"
						variant="inline-accent"
						className={ className }
						onClick={ () => void connector.openExternalUrl( link.url ) }
					>
						{ link.title }
						<ExternalLinkIcon data-icon="inline-end" />
					</Button>
				)
			) }
			<AlertDialog
				open={ state?.phase === 'confirm' }
				onOpenChange={ ( open ) => {
					if ( ! open )
						setState( ( current ) => ( current?.phase === 'confirm' ? undefined : current ) );
				} }
			>
				<DialogContent layout="compact" initialFocus={ cancel } finalFocus={ trigger }>
					<DialogHeader>
						<DialogTitle>
							{ sprintf(
								/* translators: %s: site name. */ __( 'Enable hosting for %s?' ),
								getRemoteSiteName( site )
							) }
						</DialogTitle>
						<DialogDescription render={ <div /> }>
							<p>
								{ __(
									'Your site will move to WordPress.com hosting so you can connect it to WordPress Studio.'
								) }
							</p>
							{ warnings.map( ( { addressChange }, index ) =>
								addressChange ? (
									<p key={ index }>
										{ sprintf(
											/* translators: %1$s: current site address, %2$s: new site address. */ __(
												'Your site address will change from %1$s to %2$s.'
											),
											addressChange.from,
											addressChange.to
										) }
									</p>
								) : null
							) }
						</DialogDescription>
					</DialogHeader>
					{ warnings.map( ( warning, index ) =>
						warning.addressChange ? null : (
							<Alert key={ index } variant="warning">
								{ warning.name && <AlertTitle>{ plainText( warning.name ) }</AlertTitle> }
								<AlertDescription>{ plainText( warning.description ) }</AlertDescription>
							</Alert>
						)
					) }
					<DialogFooter>
						<DialogClose render={ <Button ref={ cancel } variant="outline" /> }>
							{ __( 'Cancel' ) }
						</DialogClose>
						<Button variant="neutral" onClick={ () => void enableHosting() }>
							{ __( 'Enable hosting' ) }
						</Button>
					</DialogFooter>
				</DialogContent>
			</AlertDialog>
		</>
	);
}
