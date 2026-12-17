import '@studio/ds/theme/tokens.css';
import '@studio/ds/theme/base.css';
import '@/index.css';
import { getErrorMessage } from '@studio/common/lib/error-formatting';
import { applyTheme, resolveColorScheme } from '@studio/ds/theme';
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
	rememberPreviewRequest,
} from '@/app/live-prompt';
import { loadStartupRouter } from '@/app/load-startup-router';
import { StartupScreen } from '@/app/startup-screen';
import { persistPromise, queryClient } from '@/data/core';
import { createLiveConnector } from '@/data/core/connectors/live';
import { accountSitesQueryKey } from '@/data/queries/use-remote-sites';
import { pendingPreviewChat, PreviewStart } from '@/features/chats';
import { CloudSignIn, PromptPage } from '@/features/cloud';
import { hasLiveSession, PreviewCreationRefused, startSignIn } from '@studio/live';

// Studio Cloud's entry point where everything runs in the browser: the page, its service
// (sign-in, chats and settings) on the same origin, and the agent in a worker of the page.

declare const __STUDIO_LIVE_ASSETS__: Parameters< typeof createLiveConnector >[ 0 ][ 'assets' ];

setupBrowserErrorReporting( 'web' );

const isPreviewLink = location.pathname === '/new';
const root = createRoot( document.getElementById( 'root' )!, { onCaughtError } );

function waitForConfirmation( props: Omit< Parameters< typeof PromptPage >[ 0 ], 'onContinue' > ) {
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

	await openWorkspace( request, signedIn ).catch( ( error ) => {
		if ( ! request ) throw error;
		showError( error, request.prompt );
	} );
}

function showError( error: unknown, prompt?: string ) {
	root.render(
		<PromptPage
			prompt={ prompt }
			error={ getErrorMessage( error ) || __( 'WordPress Studio couldn’t open this request.' ) }
		/>
	);
}

async function openWorkspace(
	request: Awaited< ReturnType< typeof readPreviewRequest > >,
	signedIn: boolean
) {
	const showChat = ( status: string ) => {
		if ( request ) {
			root.render(
				<PreviewStart name={ request.name } prompt={ request.prompt } status={ status } />
			);
		}
	};
	if ( request ) {
		const needsReview =
			request.approval === 'required' || ( request.approval === 'resumed' && ! signedIn );
		if ( needsReview ) {
			await waitForConfirmation( { prompt: request.prompt, signedIn } );
		}
		if ( signedIn ) {
			showChat( __( 'Connecting' ) );
		}
		// A confirmation page can stay open past the session's expiry.
		if ( ! signedIn || ( needsReview && ! ( await hasLiveSession() ) ) ) {
			rememberPreviewRequest( request );
			startSignIn();
			return;
		}
	}

	const connector = createLiveConnector( { assets: __STUDIO_LIVE_ASSETS__ } );
	await connector.init?.();
	await Promise.all( [ applyUserPreferences( connector ), persistPromise ] );
	if ( request ) {
		let siteId: string;
		while ( true ) {
			showChat( __( 'Creating your private preview site' ) );
			try {
				siteId = await createPromptPreview( connector, request );
				break;
			} catch ( error ) {
				// A network failure can arrive after WordPress.com created the site.
				if ( ! ( error instanceof PreviewCreationRefused ) ) throw error;
				await waitForConfirmation( {
					error: error.message,
					prompt: request.prompt,
					retryLabel: __( 'Try creating site again' ),
				} );
			}
		}
		showChat( __( 'Starting chat' ) );
		let retried = false;
		while ( ! ( await openPreviewChat( connector, queryClient, siteId, request.prompt ) ) ) {
			if ( ! retried ) {
				retried = true;
				await new Promise( ( resolve ) => setTimeout( resolve, 1000 ) );
				continue;
			}
			await waitForConfirmation( {
				error: __( 'Your preview was created, but it hasn’t appeared in your site list yet.' ),
				prompt: request.prompt,
				retryLabel: __( 'Check for site again' ),
			} );
			showChat( __( 'Starting chat' ) );
		}
	}
	const router = await loadStartupRouter( connector, queryClient );
	if ( request ) {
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
			<App connector={ connector } router={ router } />
		</StrictMode>
	);
}

void bootstrap().catch( ( error ) => {
	if ( ! isPreviewLink ) {
		throw error;
	}
	showError( error );
} );
