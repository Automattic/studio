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
import { readPreviewRequest, rememberPreviewRequest, createPromptPreview } from '@/app/live-prompt';
import { loadStartupRouter } from '@/app/load-startup-router';
import { StartupScreen } from '@/app/startup-screen';
import { persistPromise, queryClient } from '@/data/core';
import { createLiveConnector, hasLiveSession } from '@/data/core/connectors/live';
import { accountSitesQueryKey } from '@/data/queries/use-remote-sites';
import { CloudSignIn, PromptPage } from '@/features/cloud';
import { readSignIn, startSignIn } from '@studio/live';

// Studio Cloud's entry point where everything runs in the browser: the page, its service
// (sign-in, chats and settings) on the same origin, and the agent in a worker of the page.

declare const __STUDIO_LIVE_ASSETS__: Parameters< typeof createLiveConnector >[ 0 ][ 'assets' ];

setupBrowserErrorReporting( 'web' );

const isPreviewLink = location.pathname === '/new';
const root = createRoot( document.getElementById( 'root' )!, { onCaughtError } );

async function bootstrap() {
	root.render( <StartupScreen /> );

	const [ request, signedIn ] = await Promise.all( [
		readPreviewRequest(),
		readSignIn() ? hasLiveSession() : false,
	] );
	const needsReview = request && ( ! signedIn || ! request.approved );
	if ( ! signedIn || needsReview ) {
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
		if ( ! signedIn ) {
			rememberPreviewRequest( request );
			startSignIn();
			return;
		}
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

	if ( request )
		root.render( <StartupScreen message={ __( 'Creating your private preview site…' ) } /> );
	const connector = createLiveConnector( { assets: __STUDIO_LIVE_ASSETS__ } );
	await connector.init?.();
	await Promise.all( [ applyUserPreferences( connector ), persistPromise ] );
	if ( request ) await createPromptPreview( connector, queryClient, request );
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
