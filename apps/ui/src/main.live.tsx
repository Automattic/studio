import '@studio/ds/theme/tokens.css';
import '@studio/ds/theme/base.css';
import '@/index.css';
import { applyTheme, resolveColorScheme } from '@studio/ds/theme';
import { __ } from '@wordpress/i18n';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '@/app';
import { applyUserPreferences } from '@/app/apply-user-preferences';
import { onCaughtError, setupBrowserErrorReporting } from '@/app/error-reporting';
import { loadStartupRouter } from '@/app/load-startup-router';
import { StartupScreen } from '@/app/startup-screen';
import { persistPromise, queryClient } from '@/data/core';
import { createLiveConnector, hasLiveSession } from '@/data/core/connectors/live';
import { accountSitesQueryKey } from '@/data/queries/use-remote-sites';
import { CloudSignIn } from '@/features/cloud';
import { readSignIn, startSignIn } from '@studio/live';

// Studio Cloud's entry point where everything runs in the browser: the page, its service
// (sign-in, chats and settings) on the same origin, and the agent in a worker of the page.

declare const __STUDIO_LIVE_ASSETS__: Parameters< typeof createLiveConnector >[ 0 ][ 'assets' ];

setupBrowserErrorReporting( 'web' );

async function bootstrap() {
	const root = createRoot( document.getElementById( 'root' )!, { onCaughtError } );
	root.render( <StartupScreen /> );

	if ( ! readSignIn() || ! ( await hasLiveSession() ) ) {
		const apply = () => applyTheme( resolveColorScheme( 'system' ), {} );
		apply();
		window.matchMedia?.( '(prefers-color-scheme: dark)' ).addEventListener( 'change', apply );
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
	const router = await loadStartupRouter( connector, queryClient );
	// The app opens on the sites this browser kept, and lists them again.
	void queryClient.invalidateQueries( { queryKey: accountSitesQueryKey( 'wpcom' ) } );

	root.render(
		<StrictMode>
			<App connector={ connector } router={ router } />
		</StrictMode>
	);
}

void bootstrap();
