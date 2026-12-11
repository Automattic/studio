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
import { getProviderSites } from '@studio/providers';
import { useQueryClient } from '@tanstack/react-query';
import { __, sprintf } from '@wordpress/i18n';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { useConnector } from '@/data/core';
import { accountSitesQuery } from '@/data/queries/use-remote-sites';
import { LIVE_SITES_QUERY_KEY } from '@/data/queries/user-scoped-query-keys';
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
// A transfer completed this recently may still be waiting on WordPress.com permissions.
const RESUME_WINDOW = 30 * 60_000;

function plainText( html: string ): string {
	// Parse in an inert template, then render only text, never the returned markup.
	const template = document.createElement( 'template' );
	template.innerHTML = html;
	return template.content.textContent ?? '';
}

/**
 * Activates a remote site's hosting features from inside Studio: checks eligibility, asks for confirmation
 * in `dialog`, starts the transfer, and waits until the provider reports the site ready.
 */
export function useHostingActivation( {
	provider,
	site,
	action,
	localSiteId,
}: {
	provider: SitesProviderId;
	site?: ProviderSites[ SitesProviderId ];
	action?: SiteLink;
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
	const triggerRef = useRef< HTMLButtonElement >( null );
	const cancel = useRef< HTMLButtonElement >( null );
	useEffect( () => () => operation.current?.abort(), [] );

	const track = ( event: TracksEventName ) =>
		site &&
		void connector.trackEvent( event, getSyncSiteTracksProps( site, provider ), localSiteId );
	const fail = ( messages: string[] ) => {
		setState( { phase: 'failed', messages } );
		track( TRACKS_EVENTS.SYNC_HOSTING_FAILED );
	};

	async function start() {
		if ( ! site || operation.current ) return;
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
						: [ __( 'This site is not eligible for hosting features.' ) ]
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
		if ( ! site || operation.current ) return;
		track( TRACKS_EVENTS.SYNC_HOSTING_STARTED );
		await watch( false, async () => {
			const started = await connector.activateRemoteSite( provider, site.id, 'initiate' );
			if ( started.step !== 'initiate' ) throw new Error( 'Unexpected activation response.' );
		} );
	}

	// Picks up an activation started earlier, from this view or another, so a reopened picker or
	// chat shows its progress instead of offering activation again.
	const probe = useEffectEvent( ( controller: AbortController ) => {
		if ( ! site || ! activation ) return;
		const needsTransfer = activation.available( site );
		if ( ! needsTransfer && ! activation.settling( site ) ) return;
		operation.current = controller;
		void ( async () => {
			try {
				const result = await connector.activateRemoteSite( provider, site.id, 'status' );
				if ( controller.signal.aborted || result.step !== 'status' ) return;
				operation.current = null;
				const recent =
					!! result.startedAt && Date.now() - Date.parse( result.startedAt ) < RESUME_WINDOW;
				if ( needsTransfer && result.status === 'pending' ) void watch( false );
				else if ( result.status === 'completed' && recent ) void watch( true );
			} catch {
				// Without a status, the site keeps offering activation and its issue.
			} finally {
				if ( operation.current === controller ) operation.current = null;
			}
		} )();
	} );
	const siteId = site?.id;
	useEffect( () => {
		if ( siteId === undefined ) return;
		const controller = new AbortController();
		probe( controller );
		return () => controller.abort();
	}, [ provider, siteId ] );

	// Waits for the transfer to complete, then for the site to be ready to use.
	async function watch( alreadyTransferred: boolean, begin?: () => Promise< void > ) {
		if ( ! site || ! activation || operation.current ) return;
		const controller = new AbortController();
		const { signal } = controller;
		operation.current = controller;
		let transferred = alreadyTransferred;
		setTransferred( transferred );
		setState( { phase: transferred ? 'waiting' : 'transferring' } );
		const timeout = setTimeout( () => {
			controller.abort();
			fail( [
				transferred
					? __(
							'Hosting features are active. WordPress.com is still finishing setup, which can take a few more minutes.'
					  )
					: __(
							'This site is taking longer than expected to become ready. Check its status on WordPress.com.'
					  ),
			] );
		}, ACTIVATION_TIMEOUT );
		signal.addEventListener( 'abort', () => clearTimeout( timeout ), { once: true } );

		try {
			await begin?.();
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
						void client.invalidateQueries( { queryKey: LIVE_SITES_QUERY_KEY } );
						return;
					}
				}
				await new Promise( ( resolve ) => setTimeout( resolve, POLL_INTERVAL ) );
			}
		} catch {
			if ( ! signal.aborted )
				fail( [
					__( 'Could not finish activating hosting features. Check the site on WordPress.com.' ),
				] );
		} finally {
			clearTimeout( timeout );
			operation.current = null;
		}
	}

	const link = transferred ? undefined : state?.phase === 'failed' ? fallback : action;
	const canActivate =
		! transferred &&
		state?.phase !== 'failed' &&
		connector.capabilities.siteActivation &&
		!! site &&
		activation?.available( site );
	const progress =
		state?.phase === 'transferring'
			? __( 'Activating hosting features…' )
			: state?.phase === 'waiting'
			? __( 'Hosting features activated. Waiting for the site to be ready…' )
			: null;
	const warnings = state?.phase === 'confirm' ? state.warnings : [];
	const dialog = (
		<AlertDialog
			open={ state?.phase === 'confirm' }
			onOpenChange={ ( open ) => {
				if ( ! open )
					setState( ( current ) => ( current?.phase === 'confirm' ? undefined : current ) );
			} }
		>
			<DialogContent layout="compact" initialFocus={ cancel } finalFocus={ triggerRef }>
				<DialogHeader>
					<DialogTitle>
						{ sprintf(
							/* translators: %s: site name. */ __( 'Activate hosting features for %s?' ),
							site ? getRemoteSiteName( site ) : ''
						) }
					</DialogTitle>
					<DialogDescription render={ <div /> }>
						<p>
							{ __(
								'Your site stays on WordPress.com. Your plan includes hosting features like SSH and SFTP, and activating them lets WordPress Studio connect to it.'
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
						{ __( 'Activate hosting features' ) }
					</Button>
				</DialogFooter>
			</DialogContent>
		</AlertDialog>
	);

	return {
		canActivate: !! canActivate,
		checking: state?.phase === 'checking',
		confirming: state?.phase === 'confirm',
		progress,
		failure: state?.phase === 'failed' ? state.messages.map( plainText ) : undefined,
		transferred,
		link,
		start,
		triggerRef,
		dialog,
	};
}
