import '@studio/ds/theme/tokens.css';
import '@studio/ds/theme/base.css';
import '@/index.css';
import { getErrorMessage } from '@studio/common/lib/error-formatting';
import { applyTheme, resolveColorScheme } from '@studio/ds/theme';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
	createMemoryHistory,
	createRootRoute,
	createRouter,
	RouterProvider,
} from '@tanstack/react-router';
import { __ } from '@wordpress/i18n';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '@/app';
import { AppProviders } from '@/app/app-providers';
import { applyUserPreferences } from '@/app/apply-user-preferences';
import { onCaughtError, setupBrowserErrorReporting } from '@/app/error-reporting';
import {
	createPromptPreview,
	openPreviewChat,
	readPreviewRequest,
	rememberPreviewRequest,
	type PreviewRequest,
} from '@/app/live-prompt';
import { loadStartupRouter } from '@/app/load-startup-router';
import { StartupScreen } from '@/app/startup-screen';
import { ConnectorProvider, persistPromise, queryClient } from '@/data/core';
import { createLiveConnector } from '@/data/core/connectors/live';
import { accountSitesQueryKey } from '@/data/queries/use-remote-sites';
import { pendingPreviewChat, PreviewStart } from '@/features/chats';
import { CloudSignIn, PromptPage, StartPage, StartSiteContext } from '@/features/cloud';
import { SettingsDialog } from '@/features/settings';
import type { SitePrompt } from '@/features/composer';
import { hasLiveSession, PreviewCreationRefused, startSignIn } from '@studio/live';

// Studio Cloud's entry point where everything runs in the browser: the page, its service
// (sign-in, chats and settings) on the same origin, and the agent in a worker of the page.

declare const __STUDIO_LIVE_ASSETS__: Parameters< typeof createLiveConnector >[ 0 ][ 'assets' ];

setupBrowserErrorReporting( 'web' );

const connector = createLiveConnector( { assets: __STUDIO_LIVE_ASSETS__ } );
const isPreviewLink = location.pathname === '/new';
const root = createRoot( document.getElementById( 'root' )!, { onCaughtError } );

function waitForRetry( props: Omit< Parameters< typeof PromptPage >[ 0 ], 'onContinue' > ) {
	return new Promise< void >( ( resolve ) =>
		root.render( <PromptPage { ...props } onContinue={ resolve } /> )
	);
}

async function bootstrap() {
	root.render( <StartupScreen /> );

	const apply = () => applyTheme( resolveColorScheme( 'system' ), {} );
	if ( isPreviewLink ) apply();
	const [ request, signedIn ] = await Promise.all( [ readPreviewRequest(), hasLiveSession() ] );
	if ( ! request && ! signedIn ) {
		apply();
		window.matchMedia?.( '(prefers-color-scheme: dark)' ).addEventListener( 'change', apply );
		root.render( <CloudSignIn onSignIn={ startSignIn } /> );
		return;
	}

	if ( request ) {
		if ( signedIn ) await initialize();
		if ( request.approval === 'resumed' && signedIn ) {
			await startPreview( request );
		} else {
			showStart( request, signedIn );
		}
		return;
	}
	await initialize();
	await openWorkspace();
}

let initialization: Promise< void > | undefined;
function initialize() {
	return ( initialization ??= initializeConnector() );
}

async function initializeConnector() {
	await connector.init?.();
	await Promise.all( [ applyUserPreferences( connector ), persistPromise ] );
}

function showStart( request: PreviewRequest, signedIn: boolean, error?: string ) {
	// Keep settings navigation in the composer separate from the shareable prompt URL.
	const router = createRouter( {
		history: createMemoryHistory( { initialEntries: [ '/' ] } ),
		routeTree: createRootRoute( {
			component: () => (
				<>
					<StartPage
						initial={ request }
						error={ error }
						onSend={ ( draft ) =>
							void startPreview( { ...draft, name: request.name, approval: 'required' } )
						}
					/>
					{ signedIn && <SettingsDialog /> }
				</>
			),
		} ),
	} );
	const page = <RouterProvider router={ router } />;
	if ( signedIn ) {
		root.render( <AppProviders connector={ connector }>{ page }</AppProviders> );
		return;
	}
	// Before login there is no workspace. Don't read cached account data or start the worker.
	const guest = { ...connector, capabilities: { ...connector.capabilities, globalSkills: false } };
	const guestQueries = new QueryClient( { defaultOptions: { queries: { enabled: false } } } );
	root.render(
		<ConnectorProvider connector={ guest }>
			<QueryClientProvider client={ guestQueries }>{ page }</QueryClientProvider>
		</ConnectorProvider>
	);
}

function showError( error: unknown, prompt?: string ) {
	root.render(
		<PromptPage
			prompt={ prompt }
			error={ getErrorMessage( error ) || __( 'WordPress Studio couldn’t open this request.' ) }
		/>
	);
}

async function startPreview( request: PreviewRequest ) {
	const showChat = ( status: string ) =>
		root.render(
			<PreviewStart name={ request.name } prompt={ request.prompt } status={ status } />
		);
	try {
		showChat( __( 'Connecting' ) );
		// The composer may have been open past the session’s expiry.
		if ( request.approval !== 'resumed' && ! ( await hasLiveSession() ) ) {
			try {
				rememberPreviewRequest( request );
			} catch {
				showStart(
					request,
					false,
					request.attachments?.length
						? __(
								'Your browser couldn’t save this draft for sign-in. Remove images and try again.'
						  )
						: __( 'Allow site storage in your browser to keep this draft during sign-in.' )
				);
				return;
			}
			startSignIn();
			return;
		}
		await initialize();
		let siteId: string;
		while ( true ) {
			showChat( __( 'Creating your private preview site' ) );
			try {
				siteId = await createPromptPreview( connector, request );
				break;
			} catch ( error ) {
				// A network failure can arrive after WordPress.com created the site.
				if ( ! ( error instanceof PreviewCreationRefused ) ) throw error;
				await waitForRetry( {
					error: error.message,
					prompt: request.prompt,
					retryLabel: __( 'Try creating site again' ),
				} );
			}
		}
		showChat( __( 'Starting chat' ) );
		let retried = false;
		while ( ! ( await openPreviewChat( connector, queryClient, siteId, request ) ) ) {
			if ( ! retried ) {
				retried = true;
				await new Promise( ( resolve ) => setTimeout( resolve, 1000 ) );
				continue;
			}
			await waitForRetry( {
				error: __( 'Your preview was created, but it hasn’t appeared in your site list yet.' ),
				prompt: request.prompt,
				retryLabel: __( 'Check for site again' ),
			} );
			showChat( __( 'Starting chat' ) );
		}
		await openWorkspace();
	} catch ( error ) {
		showError( error, request.prompt );
	}
}

function startFromWorkspace( draft: SitePrompt ) {
	void startPreview( { ...draft, approval: 'required' } );
}

async function openWorkspace() {
	const router = await loadStartupRouter( connector, queryClient );
	if ( pendingPreviewChat.getSnapshot() ) {
		// Leaving before the composer is ready cancels the send, even if the user comes back.
		const unsubscribe = router.subscribe( 'onBeforeNavigate', ( { pathChanged } ) => {
			if ( ! pathChanged ) return;
			unsubscribe();
			const pending = pendingPreviewChat.getSnapshot();
			if ( pending ) pendingPreviewChat.clear( pending );
		} );
	} else {
		// Preview links already refreshed the account list before opening the chat.
		void queryClient.invalidateQueries( { queryKey: accountSitesQueryKey( 'wpcom' ) } );
	}

	root.render(
		<StrictMode>
			<StartSiteContext.Provider value={ startFromWorkspace }>
				<App connector={ connector } router={ router } />
			</StartSiteContext.Provider>
		</StrictMode>
	);
}

void bootstrap().catch( ( error ) => {
	if ( ! isPreviewLink ) {
		throw error;
	}
	showError( error );
} );
