import { QueryClient } from '@tanstack/react-query';
import {
	createMemoryHistory,
	createRootRoute,
	createRouter,
	RouterProvider,
} from '@tanstack/react-router';
import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, onTestFinished, vi } from 'vitest';
import { App } from '@/app';
import { AppProviders } from '@/app/app-providers';
import { useSyncActivityEvents } from '@/data/queries/use-sync-site';
import { resetAppMessagesForTests } from '@/data/app-messages';
import { resetLiveSiteConnectionsForTests } from '@/data/live-site-connection';
import { NARROW_WORKSPACE_QUERY } from '@/data/resizable-panels';
import { createFakeConnector, type FakeConnector } from './fake-connector';
import type { ReactNode } from 'react';

export function mockNarrowWorkspace() {
	const matchMedia = window.matchMedia.bind( window );
	const media = vi
		.spyOn( window, 'matchMedia' )
		.mockImplementation( ( query ) =>
			query === NARROW_WORKSPACE_QUERY
				? { ...matchMedia( query ), matches: true }
				: matchMedia( query )
		);
	onTestFinished( () => media.mockRestore() );
}

export function createTestQueryClient() {
	return new QueryClient( {
		defaultOptions: {
			queries: { retry: false, gcTime: Infinity, networkMode: 'always' },
			mutations: { networkMode: 'always' },
		},
	} );
}

afterEach( () => {
	resetAppMessagesForTests();
} );

// Before each test: tearing a test down fires `focus`, which a chat still mounted answers.
beforeEach( resetLiveSiteConnectionsForTests );

interface RenderOptions {
	connector?: FakeConnector;
	queryClient?: QueryClient;
	path?: string;
}

/** Renders the whole app, router included, at `path`. */
export function renderApp( {
	connector = createFakeConnector(),
	queryClient = createTestQueryClient(),
	path = '/',
}: RenderOptions = {} ) {
	const history = createMemoryHistory( { initialEntries: [ path ] } );
	const user = userEvent.setup();
	const view = render(
		<App connector={ connector } queryClient={ queryClient } history={ history } />
	);
	return { ...view, connector, queryClient, history, user };
}

/**
 * Renders `ui` inside the app's providers and a router whose only route renders
 * it, so components that link or navigate work without the route tree.
 */
export function renderWithProviders(
	ui: ReactNode,
	{
		connector = createFakeConnector(),
		queryClient = createTestQueryClient(),
		path = '/',
	}: RenderOptions = {}
) {
	const history = createMemoryHistory( { initialEntries: [ path ] } );
	function TestRoute() {
		useSyncActivityEvents();
		return ui;
	}
	const router = createRouter( {
		routeTree: createRootRoute( { component: TestRoute } ),
		history,
	} );
	const user = userEvent.setup();
	const view = render(
		<AppProviders connector={ connector } queryClient={ queryClient }>
			<RouterProvider router={ router } />
		</AppProviders>
	);
	return { ...view, connector, queryClient, history, user };
}
