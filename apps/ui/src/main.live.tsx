import { QueryClient } from '@tanstack/react-query';
import '@studio/ds/theme/tokens.css';
import '@studio/ds/theme/base.css';
import '@/index.css';
import { getErrorMessage } from '@studio/common/lib/error-formatting';
import { applyTheme, getMotionDuration, resolveColorScheme } from '@studio/ds/theme';
import { __ } from '@wordpress/i18n';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '@/app';
import { applyUserPreferences } from '@/app/apply-user-preferences';
import { onCaughtError, setupBrowserErrorReporting } from '@/app/error-reporting';
import {
	createPromptPreview,
	openPreviewChat,
	readPreviewRequest,
	redirectLegacyNewSiteLink,
	rememberPreviewRequest,
	type PreviewRequest,
} from '@/app/live-prompt';
import { loadStartupRouter } from '@/app/load-startup-router';
import { StartupScreen } from '@/app/startup-screen';
import { persistPromise, queryClient } from '@/data/core';
import { createGuestConnector, createLiveConnector } from '@/data/core/connectors/live';
import { accountSitesQueryKey } from '@/data/queries/use-remote-sites';
import {
	pendingPreviewChat,
	PreviewStart,
	StartComposer,
	type StartNotice,
	type SitePrompt,
} from '@/features/chats';
import { StartPageContext, StartSiteContext } from '@/features/cloud';
import { hasLiveSession, PreviewCreationRefused, startSignIn } from '@studio/live';

// Studio Cloud's entry point where everything runs in the browser: the page, its service
// (sign-in, chats and settings) on the same origin, and the agent in a worker of the page.

declare const __STUDIO_MULTIPLAYER__: boolean;
declare const __STUDIO_LIVE_ASSETS__: Parameters< typeof createLiveConnector >[ 0 ][ 'assets' ];

setupBrowserErrorReporting( 'web' );
redirectLegacyNewSiteLink();

const connector = createLiveConnector( {
	assets: __STUDIO_LIVE_ASSETS__,
	multiplayer: __STUDIO_MULTIPLAYER__,
} );
const isHome = location.pathname === '/';
const returningFromSignIn = isHome && new URLSearchParams( location.search ).has( 'resume' );
const root = createRoot( document.getElementById( 'root' )!, { onCaughtError } );

function waitForRetry( { name, prompt }: PreviewRequest, error: string, label: string ) {
	return new Promise< void >( ( resolve ) =>
		root.render(
			<PreviewStart
				name={ name }
				prompt={ prompt }
				error={ error }
				retry={ { label, run: resolve } }
			/>
		)
	);
}

async function bootstrap() {
	if ( isHome ) applyTheme( resolveColorScheme( 'system' ), {} );
	if ( ! returningFromSignIn ) root.render( <StartupScreen /> );
	const session = hasLiveSession();
	let request: PreviewRequest | undefined;
	let notice: StartNotice | undefined;
	try {
		request = await readPreviewRequest();
	} catch ( cause ) {
		notice = {
			message: getErrorMessage( cause ) || __( 'WordPress Studio couldn’t open this request.' ),
		};
	}
	if ( request?.approval === 'resumed' ) {
		// Restore the submitted turn while the account and site are loading.
		await openWorkspace( request, true );
	}
	const signedIn = await session;
	if ( ! signedIn && ! isHome ) {
		startSignIn();
		return;
	}
	if ( signedIn ) await initialize();
	if ( request?.approval === 'resumed' && signedIn ) {
		await startPreview( request );
		return;
	}
	if (
		request &&
		returningFromSignIn &&
		request.signInError !== 'canceled' &&
		( ! signedIn || request.signInError === 'failed' )
	) {
		notice = { message: __( 'We couldn’t log you in to WordPress.com.' ), retrySignIn: true };
	}
	await openWorkspace( request, ! signedIn, notice );
}

let initialization: Promise< void > | undefined;
function initialize() {
	return ( initialization ??= initializeConnector() );
}

async function initializeConnector() {
	await connector.init?.();
	await Promise.all( [ applyUserPreferences( connector ), persistPromise ] );
}

function showError( error: unknown, request?: PreviewRequest ) {
	root.render(
		<PreviewStart
			name={ request?.name }
			prompt={ request?.prompt }
			error={ getErrorMessage( error ) || __( 'WordPress Studio couldn’t open this request.' ) }
		/>
	);
}

async function startPreview( request: PreviewRequest ) {
	try {
		// The composer may have been open past the session’s expiry.
		if ( request.approval !== 'resumed' && ! ( await hasLiveSession() ) ) {
			let returnTo: string;
			try {
				returnTo = rememberPreviewRequest( request );
			} catch {
				await openWorkspace( request, true, {
					message: request.attachments?.length
						? __(
								'Your browser couldn’t save this draft for sign-in. Remove images and try again.'
						  )
						: __( 'Allow site storage in your browser to keep this draft during sign-in.' ),
				} );
				return;
			}
			const duration = getMotionDuration( 'layout' );
			if ( duration ) await new Promise( ( resolve ) => setTimeout( resolve, duration ) );
			// A cached page would otherwise restore the pending turn when the visitor goes Back.
			window.addEventListener(
				'pageshow',
				( event ) => {
					if ( event.persisted ) location.reload();
				},
				{ once: true }
			);
			startSignIn( false, returnTo );
			return;
		}
		await initialize();
		let siteId: string;
		try {
			siteId = await createPromptPreview( connector, request );
		} catch ( error ) {
			// A network failure can arrive after WordPress.com created the site.
			if ( ! ( error instanceof PreviewCreationRefused ) ) throw error;
			await openWorkspace( request, false, { message: error.message } );
			return;
		}
		let retried = false;
		while ( ! ( await openPreviewChat( connector, queryClient, siteId, request ) ) ) {
			if ( ! retried ) {
				retried = true;
				await new Promise( ( resolve ) => setTimeout( resolve, 1000 ) );
				continue;
			}
			await waitForRetry(
				request,
				__( 'Your preview was created, but it hasn’t appeared in your site list yet.' ),
				__( 'Check again' )
			);
		}
		await openWorkspace();
	} catch ( error ) {
		showError( error, request );
	}
}

function startFromWorkspace( draft: SitePrompt ) {
	void startPreview( { ...draft, approval: 'required' } );
}

async function openWorkspace( request?: PreviewRequest, guest = false, notice?: StartNotice ) {
	if ( notice || request?.signInError || ( request && returningFromSignIn ) ) {
		// The signed-in home route would open the last site instead of the draft.
		history.replaceState( null, '', guest ? '/' : '/sites' );
	}
	const workspace = guest ? createGuestConnector( connector ) : connector;
	const queries = guest ? new QueryClient() : queryClient;
	const router = await loadStartupRouter( workspace, queries );
	if ( pendingPreviewChat.getSnapshot() ) {
		// Leaving before the composer is ready cancels the send, even if the user comes back.
		const unsubscribe = router.subscribe( 'onBeforeNavigate', ( { pathChanged } ) => {
			if ( ! pathChanged ) return;
			unsubscribe();
			const pending = pendingPreviewChat.getSnapshot();
			if ( pending ) pendingPreviewChat.clear( pending );
		} );
	} else if ( ! guest ) {
		// Preview links already refreshed the account list before opening the chat.
		void queryClient.invalidateQueries( { queryKey: accountSitesQueryKey( 'wpcom' ) } );
	}

	root.render(
		<StrictMode>
			<StartSiteContext.Provider value={ startFromWorkspace }>
				<StartPageContext.Provider
					value={
						request || notice ? (
							<StartComposer
								resuming={ request?.approval === 'resumed' && ! notice }
								initial={ request }
								notice={ notice }
								onSend={ ( draft ) =>
									void startPreview( { ...draft, name: request?.name, approval: 'required' } )
								}
							/>
						) : null
					}
				>
					<App
						key={ guest ? 'guest' : 'live' }
						connector={ workspace }
						queryClient={ queries }
						router={ router }
					/>
				</StartPageContext.Provider>
			</StartSiteContext.Provider>
		</StrictMode>
	);
}

void bootstrap().catch( ( error ) => {
	if ( ! isHome ) {
		throw error;
	}
	showError( error );
} );
