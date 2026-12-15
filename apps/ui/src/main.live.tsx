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
	previewTheme,
	readPreviewRequest,
	rememberPreviewRequest,
	createPromptPreview,
} from '@/app/live-prompt';
import { loadStartupRouter } from '@/app/load-startup-router';
import { StartupScreen } from '@/app/startup-screen';
import { persistPromise, queryClient } from '@/data/core';
import { createLiveConnector } from '@/data/core/connectors/live';
import { accountSitesQueryKey } from '@/data/queries/use-remote-sites';
import { PreviewStart } from '@/features/chats';
import { CloudSignIn, PromptPage } from '@/features/cloud';
import { hasLiveSession, startSignIn } from '@studio/live';

// Studio Cloud's entry point where everything runs in the browser: the page, its service
// (sign-in, chats and settings) on the same origin, and the agent in a worker of the page.

declare const __STUDIO_LIVE_ASSETS__: Parameters< typeof createLiveConnector >[ 0 ][ 'assets' ];

setupBrowserErrorReporting( 'web' );

const isPreviewLink = location.pathname === '/new';
const root = createRoot( document.getElementById( 'root' )!, { onCaughtError } );

async function bootstrap() {
	root.render( <StartupScreen /> );

	const [ request, signedIn ] = await Promise.all( [ readPreviewRequest(), hasLiveSession() ] );
	const showChat = ( status: string ) => {
		if ( request )
			root.render(
				<PreviewStart
					name={ request.name || previewTheme( request.prompt )?.name }
					prompt={ request.prompt }
					status={ status }
				/>
			);
	};
	const resuming = new URLSearchParams( location.search ).has( 'resume' );
	const needsReview = request && ( ! request.approved || ( resuming && ! signedIn ) );
	if ( request || ! signedIn ) {
		const apply = () => applyTheme( resolveColorScheme( 'system' ), {} );
		apply();
		if ( ! request )
			window.matchMedia?.( '(prefers-color-scheme: dark)' ).addEventListener( 'change', apply );
	}
	if ( needsReview ) {
		await new Promise< void >( ( resolve ) =>
			root.render(
				<PromptPage prompt={ request.prompt } signedIn={ signedIn } onContinue={ resolve } />
			)
		);
	}
	if ( signedIn ) showChat( __( 'Connecting' ) );
	// A confirmation page can stay open past the session's expiry.
	if ( request && ( ! signedIn || ( needsReview && ! ( await hasLiveSession() ) ) ) ) {
		rememberPreviewRequest( request );
		startSignIn();
		return;
	}
	if ( ! signedIn ) {
		root.render(
			<CloudSignIn
				onSignIn={ startSignIn }
				description={ __(
					'Your WordPress.com sites and Studio Code, from any browser. Log in with your WordPress.com account to open your workspace.'
				) }
			/>
		);
		return;
	}

	const connector = createLiveConnector( { assets: __STUDIO_LIVE_ASSETS__ } );
	await connector.init?.();
	await Promise.all( [ applyUserPreferences( connector ), persistPromise ] );
	if ( request ) {
		showChat( __( 'Creating your private preview site' ) );
		await createPromptPreview( connector, queryClient, request, showChat );
		showChat( __( 'Starting chat' ) );
	}
	const router = await loadStartupRouter( connector, queryClient );
	// The app opens on the sites this browser kept, and lists them again.
	void queryClient.invalidateQueries( { queryKey: accountSitesQueryKey( 'wpcom' ) } );

	root.render(
		<StrictMode>
			<App connector={ connector } router={ router } />
		</StrictMode>
	);
}

void bootstrap().catch( ( error ) => {
	if ( ! isPreviewLink ) throw error;
	root.render( <PromptPage error={ getErrorMessage( error ) } /> );
} );
