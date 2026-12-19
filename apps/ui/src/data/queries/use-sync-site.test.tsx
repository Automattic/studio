import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { SYNC_CANCELLED_MESSAGE } from '@studio/common/lib/sync/cancel';
import { QueryClientProvider } from '@tanstack/react-query';
import {
	createMemoryHistory,
	createRootRoute,
	createRouter,
	RouterContextProvider,
} from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	rememberAccountJourney,
	scopeAccountJourney,
	clearAccountJourneys,
} from '@/data/account-analytics';
import {
	dismissToast,
	getVisibleToasts,
	runNoticeAction,
	notifyRendererMounted,
} from '@/data/app-messages';
import { siteThumbnailQueryKey } from '@/data/queries/use-site-thumbnail';
import { SITES_QUERY_KEY } from '@/data/queries/use-sites';
import { WP_VERSION_QUERY_KEY } from '@/data/queries/use-wordpress-versions';
import { SNAPSHOTS_QUERY_KEY } from '@/data/queries/user-scoped-query-keys';
import { getSyncActivity, useSiteSyncActivity } from '@/data/sync-activity';
import { createFakeConnector, makeSite } from '@/test/fake-connector';
import { createTestQueryClient } from '@/test/render';
import { ConnectorProvider } from '@/data/core';
import { subscribeHeaderPanelRequest } from '@/data/use-open-header-panel';
import { PanelCommandContext } from '@/data/use-panel-command';
import { usePublishPreviewSite } from './use-preview-site';
import {
	usePullSite,
	usePushSite,
	useSyncActivityEvents,
	useSettleFromMutation,
	useSyncNoticeVisibility,
} from './use-sync-site';
import type { SyncEvent } from '@studio/common/lib/sync/activity';
import type { QueryClient } from '@tanstack/react-query';
import type { ReactNode } from 'react';

// Lets a mutation's fallback settle the sync, after the window the CLI gets to report first.
const passReportGrace = () => act( () => vi.advanceTimersByTimeAsync( 1500 ) );

beforeEach( () => {
	vi.useFakeTimers( { shouldAdvanceTime: true } );
} );

afterEach( () => {
	vi.useRealTimers();
} );

function setup(
	ui: ReactNode,
	{
		studioLogs = false,
		queryClient = createTestQueryClient(),
	}: { studioLogs?: boolean; queryClient?: QueryClient } = {}
) {
	const connector = createFakeConnector(
		{},
		{ capabilities: { nativeFolderPicker: true, annotatePreview: true, studioLogs } }
	);
	const router = createRouter( {
		routeTree: createRootRoute(),
		history: createMemoryHistory(),
	} );
	render(
		<ConnectorProvider connector={ connector }>
			<QueryClientProvider client={ queryClient }>
				<RouterContextProvider router={ router }>{ ui }</RouterContextProvider>
			</QueryClientProvider>
		</ConnectorProvider>
	);
	const publish = ( event: SyncEvent ) => connector.emit( 'onSyncActivity', event );
	return { connector, publish };
}

const latestNotice = () => getVisibleToasts().at( -1 )!;

function SyncActivityEvents() {
	useSyncActivityEvents();
	return null;
}

function Harness() {
	const pull = usePullSite();
	const activity = useSiteSyncActivity( 'site-1' );
	return (
		<>
			<SyncActivityEvents />
			<button
				type="button"
				onClick={ () => pull.mutate( { provider: 'wpcom', siteId: 'site-1', remoteSiteId: 42 } ) }
			>
				Pull
			</button>
			<div>
				{ activity?.kind === 'pending' || activity?.kind === 'error'
					? activity.message
					: activity?.kind }
			</div>
		</>
	);
}

it.each( [ 'push', 'pull', 'import', 'preview' ] as const )(
	'keeps %s progress dismissed across updates and replaces it once on completion',
	( direction ) => {
		const queryClient = createTestQueryClient();
		queryClient.setQueryData( SITES_QUERY_KEY, [
			makeSite( { id: 'notice-site', name: 'Ocean' } ),
		] );
		const { publish } = setup( <SyncActivityEvents />, { queryClient } );
		const id = `${ direction }-notice-site`;
		act( () => publish( { siteId: 'notice-site', activity: { kind: 'pending', direction } } ) );
		expect( getVisibleToasts().find( ( item ) => item.id === id ) ).toMatchObject( {
			processing: true,
			description: undefined,
		} );
		act( () => {
			dismissToast( id );
			vi.advanceTimersByTime( 300 );
		} );
		act( () =>
			publish( {
				siteId: 'notice-site',
				activity: { kind: 'pending', direction, message: 'Uploading…' },
			} )
		);
		expect( getVisibleToasts().find( ( item ) => item.id === id ) ).toBeUndefined();
		act( () => publish( { siteId: 'notice-site', activity: { kind: 'success', direction } } ) );
		act( () => publish( { siteId: 'notice-site', activity: { kind: 'success', direction } } ) );
		expect( getVisibleToasts().filter( ( item ) => item.id === id ) ).toHaveLength( 1 );
		expect( getVisibleToasts().find( ( item ) => item.id === id ) ).toMatchObject( {
			intent: 'success',
			processing: undefined,
		} );
	}
);

it( 'does not let a previous mutation fallback finish a newer transfer', async () => {
	function FallbackHarness() {
		const settle = useSettleFromMutation();
		return (
			<>
				<SyncActivityEvents />
				<button type="button" onClick={ () => settle( 'fallback-site', 'pull' ) }>
					Settle
				</button>
			</>
		);
	}
	const { publish } = setup( <FallbackHarness /> );
	act( () =>
		publish( { siteId: 'fallback-site', activity: { kind: 'pending', direction: 'pull' } } )
	);
	fireEvent.click( screen.getByRole( 'button', { name: 'Settle' } ) );
	act( () =>
		publish( { siteId: 'fallback-site', activity: { kind: 'success', direction: 'pull' } } )
	);
	act( () =>
		publish( { siteId: 'fallback-site', activity: { kind: 'pending', direction: 'pull' } } )
	);
	await passReportGrace();
	expect( getSyncActivity( 'fallback-site' )?.kind ).toBe( 'pending' );
	expect(
		getVisibleToasts().find( ( item ) => item.id === 'pull-fallback-site' )?.processing
	).toBe( true );
	act( () =>
		publish( { siteId: 'fallback-site', activity: { kind: 'success', direction: 'pull' } } )
	);
} );

describe( 'usePullSite', () => {
	it.each( [ new Error( 'Pull failed' ), new Error( SYNC_CANCELLED_MESSAGE ) ] )(
		'completes a connect journey once after a failed or cancelled pull is retried (%s)',
		async ( error ) => {
			const { connector } = setup( <Harness /> );
			const context = {
				placement: 'add_site_connect',
				intent: 'connect_site',
				journey_id: crypto.randomUUID(),
			} as const;
			rememberAccountJourney( connector, context );
			scopeAccountJourney( connector, context, 'site-1:42' );
			connector.pullSite.mockRejectedValueOnce( error );
			const completions = () =>
				connector.trackEvent.mock.calls.filter(
					( [ name ] ) => name === TRACKS_EVENTS.ACCOUNT_JOURNEY_COMPLETED
				);
			fireEvent.click( screen.getByRole( 'button', { name: 'Pull' } ) );
			await waitFor( () => expect( connector.pullSite ).toHaveBeenCalledTimes( 1 ) );
			await passReportGrace();
			expect( completions() ).toHaveLength( 0 );
			fireEvent.click( screen.getByRole( 'button', { name: 'Pull' } ) );
			await waitFor( () =>
				expect( completions() ).toEqual( [
					[ TRACKS_EVENTS.ACCOUNT_JOURNEY_COMPLETED, { ...context, completion_kind: 'sync_pull' } ],
				] )
			);
			fireEvent.click( screen.getByRole( 'button', { name: 'Pull' } ) );
			await waitFor( () => expect( connector.pullSite ).toHaveBeenCalledTimes( 3 ) );
			await passReportGrace();
			expect( completions() ).toHaveLength( 1 );
		}
	);

	it.each( [ 'unscoped', 'other-site:42', 'site-1:99', 'expired', 'account-changed' ] )(
		'does not complete an unrelated or invalid connect journey (%s)',
		async ( scope ) => {
			const { connector } = setup( <Harness /> );
			const context = {
				placement: 'add_site_connect',
				intent: 'connect_site',
				journey_id: crypto.randomUUID(),
			} as const;
			rememberAccountJourney( connector, context );
			if ( scope !== 'unscoped' )
				scopeAccountJourney(
					connector,
					context,
					[ 'expired', 'account-changed' ].includes( scope ) ? 'site-1:42' : scope
				);
			if ( scope === 'expired' ) vi.setSystemTime( Date.now() + 24 * 60 * 60 * 1000 + 1 );
			if ( scope === 'account-changed' ) clearAccountJourneys( connector );
			fireEvent.click( screen.getByRole( 'button', { name: 'Pull' } ) );
			await waitFor( () => expect( connector.pullSite ).toHaveBeenCalledTimes( 1 ) );
			await passReportGrace();
			expect(
				connector.trackEvent.mock.calls.filter(
					( [ name ] ) => name === TRACKS_EVENTS.ACCOUNT_JOURNEY_COMPLETED
				)
			).toHaveLength( 0 );
		}
	);

	// The agent, a terminal or another window can start the sync: the UI only
	// ever sees the activity the CLI publishes.
	it( 'shows and announces a sync this UI did not start', () => {
		const queryClient = createTestQueryClient();
		queryClient.setQueryData( SITES_QUERY_KEY, [ makeSite( { name: 'Demo Site' } ) ] );
		const { publish } = setup( <Harness />, { queryClient } );
		act( () =>
			publish( {
				siteId: 'site-1',
				activity: { kind: 'pending', direction: 'pull', message: 'Pulling changes…', progress: 5 },
			} )
		);
		expect( latestNotice() ).toMatchObject( {
			title: '05% · Pulling changes…',
			description: undefined,
		} );
		act( () =>
			publish( {
				siteId: 'site-1',
				activity: { kind: 'pending', direction: 'pull', message: 'Creating remote backup… (24%)' },
			} )
		);
		expect( screen.getByText( 'Creating remote backup… (24%)' ) ).toBeVisible();

		act( () => publish( { siteId: 'site-1', activity: { kind: 'success', direction: 'pull' } } ) );
		expect( screen.getByText( 'success' ) ).toBeVisible();
		expect( latestNotice() ).toMatchObject( {
			intent: 'success',
			title: 'Changes pulled into Demo Site',
			action: { label: 'View site' },
		} );
	} );

	// An import replaces the site wholesale, so everything read off it is stale.
	it( 'refreshes what an import changed once it settles', () => {
		const queryClient = createTestQueryClient();
		const staleKeys = [
			SITES_QUERY_KEY,
			[ ...WP_VERSION_QUERY_KEY, 'site-2' ],
			siteThumbnailQueryKey( 'site-2' ),
		];
		staleKeys.forEach( ( key ) => queryClient.setQueryData( key, 'before-import' ) );
		queryClient.setQueryData( SITES_QUERY_KEY, [ makeSite( { id: 'site-2' } ) ] );
		const { publish } = setup( <SyncActivityEvents />, { queryClient } );

		act( () =>
			publish( { siteId: 'site-2', activity: { kind: 'pending', direction: 'import' } } )
		);
		act( () =>
			publish( { siteId: 'site-2', activity: { kind: 'success', direction: 'import' } } )
		);

		staleKeys.forEach( ( key ) =>
			expect( queryClient.getQueryState( key )?.isInvalidated ).toBe( true )
		);
		expect( latestNotice() ).toMatchObject( { intent: 'success', title: 'Import finished' } );
	} );

	it( 'announces a button sync once when the CLI reports after it exits', async () => {
		const { connector, publish } = setup( <Harness /> );
		// The CLI's events arrive just after the CLI process has already exited.
		connector.pullSite.mockImplementation( async () => {
			setTimeout( () => {
				publish( { siteId: 'site-1', activity: { kind: 'pending', direction: 'pull' } } );
				publish( {
					siteId: 'site-1',
					activity: { kind: 'error', direction: 'pull', message: 'Auth failed' },
				} );
			}, 50 );
			throw new Error( 'Auth failed' );
		} );

		fireEvent.click( screen.getByRole( 'button', { name: 'Pull' } ) );
		await passReportGrace();

		expect( getVisibleToasts().filter( ( notice ) => notice.intent === 'error' ) ).toHaveLength(
			1
		);
	} );

	it.each( [
		[ 'pull', true, 'Couldn’t pull changes', undefined ],
		[
			'import',
			false,
			"Import didn't complete",
			'Check that the backup is complete and in a supported format, then try again.',
		],
	] as const )(
		'shows plain language for a failed %s (logs available: %s)',
		async ( direction, studioLogs, title, copy ) => {
			vi.spyOn( console, 'error' ).mockImplementation( () => undefined );
			const { connector, publish } = setup( <Harness />, { studioLogs } );
			const rawError = 'CliCommandError: [Last error message] Failed: 500 status code';

			act( () => publish( { siteId: 'site-1', activity: { kind: 'pending', direction } } ) );
			act( () =>
				publish( {
					siteId: 'site-1',
					activity: { kind: 'error', direction, message: rawError },
				} )
			);

			expect(
				screen.getByText(
					direction === 'import' ? /Couldn't import this backup/ : /Couldn't copy the live site/
				)
			).toBeVisible();
			expect( screen.queryByText( /CliCommandError/ ) ).not.toBeInTheDocument();
			expect( latestNotice() ).toMatchObject( {
				intent: 'error',
				title,
				description: copy,
			} );
			expect( latestNotice().action?.label ).toBe(
				direction === 'pull' ? 'Open Publish' : undefined
			);
			expect( console.error ).toHaveBeenCalledWith( 'Sync activity failed:', direction, rawError );
			expect( connector.openStudioLogs ).not.toHaveBeenCalled();
		}
	);

	it( 'links a failed preview to the logs', async () => {
		const { connector, publish } = setup( <Harness />, { studioLogs: true } );
		const reason = 'The preview site could not be built from the archive: Import reference #123';

		act( () =>
			publish( { siteId: 'site-1', activity: { kind: 'pending', direction: 'preview' } } )
		);
		act( () =>
			publish( {
				siteId: 'site-1',
				activity: { kind: 'error', direction: 'preview', message: reason },
			} )
		);

		expect( latestNotice() ).toMatchObject( { intent: 'error', description: reason } );
		expect( latestNotice().action?.label ).toBe( 'Open logs' );
		await latestNotice().action?.onClick();
		expect( connector.openStudioLogs ).toHaveBeenCalledTimes( 1 );
	} );
} );

describe( 'cancelling a live sync', () => {
	function SyncHarness() {
		const pull = usePullSite();
		const push = usePushSite();
		const variables = { provider: 'wpcom' as const, siteId: 'site-1', remoteSiteId: 42 };
		return (
			<>
				<button type="button" onClick={ () => pull.mutate( variables ) }>
					Pull
				</button>
				<button type="button" onClick={ () => push.mutate( variables ) }>
					Push
				</button>
			</>
		);
	}

	it( 'cancels an in-progress preview update from the notice', async () => {
		function PreviewHarness() {
			const publish = usePublishPreviewSite();
			return (
				<button
					type="button"
					onClick={ () =>
						publish.mutate( { siteId: 'site-1', existingHostname: 'preview.example.com' } )
					}
				>
					Update preview
				</button>
			);
		}
		const { connector, publish } = setup(
			<>
				<PreviewHarness />
				<SyncActivityEvents />
			</>
		);
		connector.publishPreviewSite.mockImplementation( () => new Promise( () => {} ) );

		fireEvent.click( screen.getByRole( 'button', { name: 'Update preview' } ) );
		publish( {
			siteId: 'site-1',
			activity: {
				kind: 'pending',
				direction: 'preview',
				hostname: 'preview.example.com',
				action: 'ready',
				message: 'Updating preview site…',
			},
		} );
		await waitFor( () =>
			expect(
				getVisibleToasts().find( ( notice ) => notice.id === 'preview-site-1' )?.action?.label
			).toBe( 'Stop waiting' )
		);
		await getVisibleToasts()
			.find( ( notice ) => notice.id === 'preview-site-1' )!
			.action!.onClick();
		expect( connector.cancelSync ).toHaveBeenCalledWith( 'site-1', 'preview' );
		act( () =>
			publish( { siteId: 'site-1', activity: { kind: 'cancelled', direction: 'preview' } } )
		);
		expect(
			getVisibleToasts().find( ( notice ) => notice.id === 'preview-site-1' )?.description
		).toMatch( /may still finish/ );
	} );

	it.each( [
		[ 'Pull', 'pullSite' ],
		[ 'Push', 'pushSite' ],
	] as const )( 'settles a cancelled %s as cancelled', async ( button, method ) => {
		const { connector } = setup( <SyncHarness /> );
		connector[ method ].mockRejectedValue( new Error( SYNC_CANCELLED_MESSAGE ) );

		fireEvent.click( screen.getByRole( 'button', { name: button } ) );
		await passReportGrace();

		await waitFor( () => expect( getSyncActivity( 'site-1' )?.kind ).toBe( 'cancelled' ) );
		expect( getVisibleToasts().some( ( notice ) => notice.intent === 'success' ) ).toBe( false );
	} );
} );

it.each( [
	[ undefined, 'preview_create' ],
	[ 'preview.example', 'preview_update' ],
] as const )(
	'reports the requested preview operation kind (%s)',
	async ( existingHostname, kind ) => {
		function Preview() {
			const publish = usePublishPreviewSite();
			return (
				<button onClick={ () => publish.mutate( { siteId: 'site-1', existingHostname } ) }>
					Publish preview
				</button>
			);
		}
		const { connector } = setup( <Preview /> );
		connector.publishPreviewSite.mockResolvedValue( { url: 'https://preview.example' } );
		const context = {
			placement: 'share',
			intent: 'share',
			journey_id: crypto.randomUUID(),
		} as const;
		rememberAccountJourney( connector, context, 'site-1' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Publish preview' } ) );
		await waitFor( () =>
			expect( connector.trackEvent ).toHaveBeenCalledWith(
				TRACKS_EVENTS.ACCOUNT_JOURNEY_COMPLETED,
				{ ...context, completion_kind: kind }
			)
		);
	}
);

it( 'keeps a successful transfer with a warning until dismissed, including after View', async () => {
	const queryClient = createTestQueryClient();
	queryClient.setQueryData( SITES_QUERY_KEY, [
		makeSite( { id: 'warning-site', name: 'Ocean' } ),
	] );
	const { publish } = setup( <SyncActivityEvents />, { queryClient } );
	act( () =>
		publish( { siteId: 'warning-site', activity: { kind: 'pending', direction: 'pull' } } )
	);
	act( () =>
		publish( {
			siteId: 'warning-site',
			activity: { kind: 'success', direction: 'pull', warning: 'Some files were skipped.' },
		} )
	);
	const warning = getVisibleToasts().find( ( item ) => item.id === 'pull-warning-site' )!;
	expect( warning ).toMatchObject( {
		intent: 'warning',
		durationMs: 0,
		description: 'Some files were skipped.',
		action: { dismissOnSuccess: false },
	} );
	await warning.action!.onClick();
	await act( () => vi.advanceTimersByTimeAsync( 60_000 ) );
	expect( getVisibleToasts().find( ( item ) => item.id === warning.id )?.leaving ).not.toBe( true );
} );

it( 'shows a preview that worked with a warning as a warning', () => {
	const queryClient = createTestQueryClient();
	queryClient.setQueryData( SITES_QUERY_KEY, [
		makeSite( { id: 'preview-site', name: 'Ocean' } ),
	] );
	const { publish } = setup( <SyncActivityEvents />, { queryClient } );
	act( () =>
		publish( { siteId: 'preview-site', activity: { kind: 'pending', direction: 'preview' } } )
	);
	act( () =>
		publish( {
			siteId: 'preview-site',
			activity: { kind: 'success', direction: 'preview', warning: 'Theme edits won’t show.' },
		} )
	);
	expect( latestNotice() ).toMatchObject( {
		intent: 'warning',
		title: 'Preview is missing your theme edits',
		description: undefined,
		action: { label: 'Copy link', dismissOnSuccess: false },
	} );
} );

it( 'keeps an incomplete pull visible and opens recovery for its destination', async () => {
	const request = vi.fn();
	const unsubscribe = subscribeHeaderPanelRequest( 'incomplete-site', 'publish', request );
	const queryClient = createTestQueryClient();
	queryClient.setQueryData( SITES_QUERY_KEY, [
		makeSite( { id: 'incomplete-site', name: 'Fieldwork' } ),
	] );
	try {
		const { publish } = setup(
			<PanelCommandContext.Provider
				value={ {
					siteId: 'incomplete-site',
					chatHidden: false,
					isLive: false,
					close: () => {},
					toggle: () => {},
				} }
			>
				<SyncActivityEvents />
			</PanelCommandContext.Provider>,
			{ queryClient }
		);
		act( () =>
			publish( {
				siteId: 'incomplete-site',
				activity: { kind: 'pending', direction: 'pull', provider: 'wpcom', remoteSiteId: 42 },
			} )
		);
		act( () =>
			publish( {
				siteId: 'incomplete-site',
				activity: {
					kind: 'error',
					direction: 'pull',
					message: 'Import failed',
					localSiteIncomplete: true,
				},
			} )
		);
		const failure = latestNotice();
		expect( failure ).toMatchObject( {
			title: 'Pull failed for Fieldwork',
			description: undefined,
			durationMs: 0,
			action: { label: 'Open Publish', dismissOnSuccess: false },
		} );
		await failure.action!.onClick();
		expect( request ).toHaveBeenCalledWith( {
			panel: 'publish',
			view: 'pull',
			siteId: 'incomplete-site',
			provider: 'wpcom',
			remoteSiteId: 42,
		} );
	} finally {
		unsubscribe();
	}
} );

it( 'offers restarting after changes were pulled but the site could not restart', async () => {
	const { publish, connector } = setup( <SyncActivityEvents /> );
	act( () =>
		publish( { siteId: 'restart-site', activity: { kind: 'pending', direction: 'pull' } } )
	);
	act( () =>
		publish( {
			siteId: 'restart-site',
			activity: {
				kind: 'error',
				direction: 'pull',
				message: 'Restart failed',
				localChangesApplied: true,
			},
		} )
	);
	const failure = getVisibleToasts().find( ( item ) => item.id === 'pull-restart-site' )!;
	expect( failure ).toMatchObject( {
		title: 'Site couldn’t restart',
		description: 'Your changes were pulled successfully.',
		durationMs: 0,
		action: { label: 'Start site' },
	} );
	await failure.action!.onClick();
	expect( connector.startSite ).toHaveBeenCalledWith( 'restart-site' );
} );

it( 'keeps preview creation progress and completion visible after reopening the panel', async () => {
	function PreviewPanel() {
		const [ open, setOpen ] = useState( true );
		useSyncNoticeVisibility( 'panel-notice', open );
		return (
			<>
				<SyncActivityEvents />
				<button onClick={ () => setOpen( ! open ) }>{ open ? 'Close panel' : 'Open panel' }</button>
			</>
		);
	}
	const queryClient = createTestQueryClient();
	queryClient.setQueryData( SITES_QUERY_KEY, [
		makeSite( { id: 'panel-notice', name: 'Ocean' } ),
	] );
	const { publish } = setup( <PreviewPanel />, { queryClient } );
	const pending = () =>
		publish( {
			siteId: 'panel-notice',
			activity: { kind: 'pending', direction: 'preview', message: 'Uploading archive…' },
		} );
	const notice = () =>
		getVisibleToasts().find( ( item ) => item.id === 'preview-panel-notice' && ! item.leaving );
	act( pending );
	expect( notice() ).toBeUndefined();
	fireEvent.click( screen.getByRole( 'button', { name: 'Close panel' } ) );
	expect( notice() ).toMatchObject( {
		title: 'Creating preview link…',
		description: undefined,
		processing: true,
	} );
	const visible = notice();
	fireEvent.click( screen.getByRole( 'button', { name: 'Open panel' } ) );
	expect( notice() ).toBe( visible );
	act( pending );
	expect( notice() ).toMatchObject( { title: 'Creating preview link…', processing: true } );
	act( () =>
		publish( { siteId: 'panel-notice', activity: { kind: 'success', direction: 'preview' } } )
	);
	expect( notice() ).toMatchObject( {
		title: 'Preview ready',
		description: undefined,
		durationMs: 0,
		processing: undefined,
	} );
} );

it( 'allows repeated copying during and after the confirmation', async () => {
	// The exact timings below fail when the clock also follows real time.
	vi.useFakeTimers();
	const queryClient = createTestQueryClient();
	queryClient.setQueryData( SITES_QUERY_KEY, [ makeSite( { id: 'copy-notice', name: 'Ocean' } ) ] );
	queryClient.setQueryData( SNAPSHOTS_QUERY_KEY, [
		{
			localSiteId: 'copy-notice',
			url: 'ocean.example.com',
			shareUrl: 'https://ocean.example.com/?share=secret',
			date: Date.now(),
		},
	] );
	const { connector, publish } = setup( <SyncActivityEvents />, { queryClient } );
	act( () => {
		notifyRendererMounted();
		publish( { siteId: 'copy-notice', activity: { kind: 'pending', direction: 'preview' } } );
		publish( { siteId: 'copy-notice', activity: { kind: 'success', direction: 'preview' } } );
	} );
	const notice = () => getVisibleToasts().find( ( item ) => item.id === 'preview-copy-notice' );
	await act( () => vi.advanceTimersByTimeAsync( 10_000 ) );
	expect( notice()?.leaving ).toBeUndefined();
	await act( async () => {
		await runNoticeAction( notice()!.action! );
	} );
	expect( connector.copyText ).toHaveBeenCalledWith( 'https://ocean.example.com/?share=secret' );
	expect( notice() ).toMatchObject( {
		title: 'Preview ready',
		description: undefined,
		durationMs: 0,
		action: { label: 'Copied' },
	} );
	await act( () => vi.advanceTimersByTimeAsync( 1000 ) );
	await act( async () => {
		await runNoticeAction( notice()!.action! );
	} );
	await act( () => vi.advanceTimersByTimeAsync( 1000 ) );
	expect( notice()?.action?.label ).toBe( 'Copied' );
	await act( () => vi.advanceTimersByTimeAsync( 1000 ) );
	expect( notice() ).toMatchObject( { durationMs: 0, action: { label: 'Copy link' } } );
	await act( async () => {
		await runNoticeAction( notice()!.action! );
	} );
	expect( connector.copyText ).toHaveBeenCalledTimes( 3 );
	expect( notice()?.action?.label ).toBe( 'Copied' );
} );

it.each( [
	{ direction: 'preview', hostname: 'ocean.example.com', title: 'Publishing changes…' },
	{ direction: 'push', title: 'Publishing changes…' },
	{ direction: 'pull', title: 'Pulling changes…' },
	{ direction: 'import', title: 'Importing backup…' },
] as const )(
	'keeps $direction progress visible after the panel reopens',
	( { direction, title, ...details } ) => {
		const siteId = `visibility-${ direction }`;
		function Panel() {
			const [ open, setOpen ] = useState( true );
			useSyncNoticeVisibility( siteId, open );
			return (
				<>
					<SyncActivityEvents />
					<button onClick={ () => setOpen( ! open ) }>Toggle panel</button>
				</>
			);
		}
		const queryClient = createTestQueryClient();
		queryClient.setQueryData( SITES_QUERY_KEY, [ makeSite( { id: siteId, name: 'Ocean' } ) ] );
		const { publish } = setup( <Panel />, { queryClient } );
		const pending = ( message = 'Transferring files…' ) =>
			publish( {
				siteId,
				activity: { kind: 'pending', direction, message, ...details },
			} );
		const notice = () =>
			getVisibleToasts().find(
				( item ) => item.id === `${ direction }-${ siteId }` && ! item.leaving
			);
		act( pending );
		expect( notice() ).toBeUndefined();
		fireEvent.click( screen.getByRole( 'button', { name: 'Toggle panel' } ) );
		expect( notice() ).toMatchObject( {
			title,
			description: direction === 'push' || direction === 'pull' ? 'Transferring files…' : undefined,
			processing: true,
		} );
		const visible = notice();
		fireEvent.click( screen.getByRole( 'button', { name: 'Toggle panel' } ) );
		expect( notice() ).toBe( visible );
		act( () => pending( 'Finishing transfer…' ) );
		expect( notice() ).toMatchObject( {
			title,
			description: direction === 'push' || direction === 'pull' ? 'Finishing transfer…' : undefined,
			processing: true,
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Toggle panel' } ) );
		expect( notice() ).toMatchObject( { title, processing: true } );
	}
);

it( 'keeps live push cancellation in the notification while the publishing panel is open', async () => {
	const siteId = 'publish-notification';
	function Panel() {
		useSyncNoticeVisibility( siteId, true, true );
		const push = usePushSite();
		return (
			<>
				<SyncActivityEvents />
				<button onClick={ () => push.mutate( { provider: 'wpcom', siteId, remoteSiteId: 42 } ) }>
					Push
				</button>
			</>
		);
	}
	const { connector, publish } = setup( <Panel /> );
	connector.pushSite.mockImplementation( () => new Promise( () => {} ) );
	fireEvent.click( screen.getByRole( 'button', { name: 'Push' } ) );
	await waitFor( () => expect( connector.pushSite ).toHaveBeenCalled() );
	act( () =>
		publish( {
			siteId,
			activity: {
				kind: 'pending',
				direction: 'push',
				provider: 'wpcom',
				remoteSiteId: 42,
				phase: 'uploading',
				progress: 35,
			},
		} )
	);
	const notice = () => getVisibleToasts().find( ( item ) => item.id === `push-${ siteId }` );
	expect( notice()?.description ).toContain( '35%' );
	const cancel = notice()?.action;
	expect( cancel?.label ).toBe( 'Cancel' );
	act( () =>
		publish( {
			siteId,
			activity: {
				kind: 'success',
				direction: 'push',
				provider: 'spacefast',
				remoteSiteId: 'spc_other',
			},
		} )
	);
	expect( getSyncActivity( siteId )?.kind ).toBe( 'pending' );
	act( () =>
		publish( {
			siteId,
			activity: {
				kind: 'pending',
				direction: 'push',
				provider: 'wpcom',
				remoteSiteId: 42,
				phase: 'applyingChanges',
			},
		} )
	);
	expect( notice()?.action ).toBeUndefined();
	await cancel?.onClick();
	expect( connector.cancelSync ).not.toHaveBeenCalled();
} );

it.each( [ 'preview', 'push' ] as const )(
	'confirms published changes for an existing %s destination',
	( direction ) => {
		const queryClient = createTestQueryClient();
		const siteId = `updated-${ direction }`;
		queryClient.setQueryData( SITES_QUERY_KEY, [ makeSite( { id: siteId, name: 'Ocean' } ) ] );
		const { publish } = setup( <SyncActivityEvents />, { queryClient } );
		act( () =>
			publish( {
				siteId,
				activity: {
					kind: 'pending',
					direction,
					hostname: direction === 'preview' ? 'ocean.example.com' : undefined,
				},
			} )
		);
		expect(
			getVisibleToasts().find( ( notice ) => notice.id === `${ direction }-${ siteId }` )?.title
		).toBe( 'Publishing changes…' );
		act( () => publish( { siteId, activity: { kind: 'success', direction } } ) );
		expect(
			getVisibleToasts().find( ( notice ) => notice.id === `${ direction }-${ siteId }` )
		).toMatchObject( {
			title: direction === 'preview' ? 'Preview updated' : 'Changes published',
			description: undefined,
		} );
	}
);
