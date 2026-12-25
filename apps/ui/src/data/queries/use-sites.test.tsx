import { SITE_EVENTS } from '@studio/common/lib/cli-events';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { dismissToast, getVisibleToasts, runNoticeAction } from '@/data/app-messages';
import { ConnectorProvider } from '@/data/core';
import { PortConflictError } from '@/data/core/port-conflict';
import { updateResponsivePreview, useResponsivePreview } from '@/data/responsive-preview';
import { useIsSiteRestarting } from '@/data/site-restarts';
import { deferred } from '@/test/deferred';
import { createFakeConnector, makeSite, type FakeConnector } from '@/test/fake-connector';
import { createTestQueryClient } from '@/test/render';
import {
	notifySiteCreated,
	useAutoStartSites,
	useCreateSite,
	useExportFullSite,
	useExportDatabase,
	useIsSiteBusy,
	useIsSiteStarting,
	useIsSiteStopping,
	useRestartSite,
	useSites,
	useStartSite,
	useStopSite,
	useSyncSitesWithEvents,
} from './use-sites';
import type { SiteDetails } from '@/data/core';
import type { ReactNode } from 'react';

function providers( connector: FakeConnector, queryClient = createTestQueryClient() ) {
	return ( { children }: { children: ReactNode } ) => (
		<ConnectorProvider connector={ connector }>
			<QueryClientProvider client={ queryClient }>{ children }</QueryClientProvider>
		</ConnectorProvider>
	);
}

describe( 'site mutation status', () => {
	it( 'does not rescan pending mutations when an idle observer updates its options', () => {
		const client = createTestQueryClient();
		const wrapper = providers( createFakeConnector(), client );
		const cache = client.getMutationCache();
		const status = renderHook( () => useIsSiteBusy( makeSite() ), { wrapper } );
		const start = renderHook( useStartSite, { wrapper } );
		const scans = vi.spyOn( cache, 'getAll' );

		start.rerender();

		expect( scans ).not.toHaveBeenCalled();
		status.unmount();
		expect( cache.hasListeners() ).toBe( false );
	} );

	it( 'tracks each phase of a restart for the selected site until a failed start settles', async () => {
		const site = makeSite( { id: 'restarting' } );
		const connector = createFakeConnector( { sites: [ site ] } );
		const stop = deferred< void >();
		const start = deferred< void >();
		connector.stopSite.mockReturnValueOnce( stop.promise );
		connector.startSite.mockReturnValueOnce( start.promise );
		const wrapper = providers( connector );
		const restart = renderHook( useRestartSite, { wrapper } );
		const { result, rerender } = renderHook(
			( current ) => ( {
				busy: useIsSiteBusy( current ),
				restarting: useIsSiteRestarting( current ),
				starting: useIsSiteStarting( current.id ),
				stopping: useIsSiteStopping( current.id ),
			} ),
			{ wrapper, initialProps: site }
		);
		const idle = { busy: false, restarting: false, starting: false, stopping: false };

		const pending = restart.result.current.mutateAsync( site.id );
		await waitFor( () =>
			expect( result.current ).toEqual( { ...idle, busy: true, restarting: true, stopping: true } )
		);
		rerender( makeSite( { id: 'other' } ) );
		expect( result.current ).toEqual( idle );
		stop.resolve();
		await waitFor( () => expect( connector.startSite ).toHaveBeenCalledWith( site.id ) );
		rerender( site );
		expect( result.current ).toEqual( { ...idle, busy: true, restarting: true, starting: true } );

		start.reject( new Error( 'Could not start' ) );
		await expect( pending ).rejects.toThrow( 'Could not start' );
		await waitFor( () => expect( result.current ).toEqual( idle ) );
	} );
} );

describe( 'useAutoStartSites', () => {
	function renderAutoStart() {
		const connector = createFakeConnector( {
			sites: [
				makeSite( { id: 'stopped-auto-start', autoStart: true } ),
				makeSite( { id: 'already-running', autoStart: true, running: true } ),
				makeSite( { id: 'stopped-no-flag' } ),
			],
		} );
		renderHook( useAutoStartSites, { wrapper: providers( connector ) } );
		return connector;
	}

	it( 'starts only the stopped sites flagged for auto-start, without announcing them', async () => {
		const connector = renderAutoStart();
		await waitFor( () =>
			expect( connector.startSite ).toHaveBeenCalledWith( 'stopped-auto-start' )
		);
		expect( connector.startSite ).toHaveBeenCalledTimes( 1 );
		expect( getVisibleToasts() ).toHaveLength( 0 );
	} );

	it( 'starts from the list read this launch, not the one persisted before the quit', async () => {
		const site = { ...makeSite(), url: 'http://localhost:9010' };
		const connector = createFakeConnector();
		let readList = ( _sites: SiteDetails[] ) => {};
		connector.getSites.mockImplementation(
			() => new Promise< SiteDetails[] >( ( resolve ) => ( readList = resolve ) )
		);
		const queryClient = createTestQueryClient();
		queryClient.setQueryData( [ 'sites' ], [ site ] );
		const { result } = renderHook(
			() => {
				useSyncSitesWithEvents();
				useAutoStartSites();
				return useSites();
			},
			{
				wrapper: ( { children } ) => (
					<ConnectorProvider connector={ connector }>
						<QueryClientProvider client={ queryClient }>{ children }</QueryClientProvider>
					</ConnectorProvider>
				),
			}
		);

		// The status the CLI reports for each site as the app launches, landing
		// before the list is read.
		const reported = { ...site, name: 'Renamed' };
		act( () =>
			connector.emit( 'onSiteEvent', {
				event: SITE_EVENTS.UPDATED,
				siteId: site.id,
				site: reported,
				running: false,
			} )
		);
		await waitFor( () => expect( result.current.data?.[ 0 ].name ).toBe( 'Renamed' ) );
		await act( async () => readList( [ { ...reported, autoStart: true } ] ) );

		await waitFor( () => expect( connector.startSite ).toHaveBeenCalledWith( site.id ) );
	} );
} );

describe( 'useCreateSite', () => {
	it( 'keeps one dismissible failure per destination and clears it on a successful retry', async () => {
		const connector = createFakeConnector();
		connector.createSite
			.mockRejectedValueOnce( new Error( 'Folder is not empty' ) )
			.mockRejectedValueOnce( new Error( 'Permission denied' ) )
			.mockResolvedValueOnce( makeSite( { name: 'Bakery', path: '/sites/bakery' } ) );
		const { result } = renderHook( () => useCreateSite(), { wrapper: providers( connector ) } );
		const params = { name: 'Bakery', path: '/sites/bakery' };
		await expect( result.current.mutateAsync( params ) ).rejects.toThrow();
		const id = getVisibleToasts()[ 0 ].id;
		expect( getVisibleToasts()[ 0 ] ).toMatchObject( {
			title: 'Couldn’t create site: Bakery',
			description: 'Folder is not empty',
			durationMs: 0,
		} );
		expect( getVisibleToasts()[ 0 ].dismissible ).not.toBe( false );
		await expect( result.current.mutateAsync( params ) ).rejects.toThrow();
		expect( getVisibleToasts() ).toHaveLength( 1 );
		expect( getVisibleToasts()[ 0 ] ).toMatchObject( { id, description: 'Permission denied' } );
		await result.current.mutateAsync( params );
		expect( getVisibleToasts() ).toHaveLength( 0 );
	} );

	it( 'announces the created site, and a failure', async () => {
		const connector = createFakeConnector();
		connector.createSite
			.mockResolvedValueOnce( makeSite( { name: 'Bakery' } ) )
			.mockRejectedValueOnce( new Error( 'Folder is not empty' ) );
		const { result } = renderHook( () => useCreateSite(), { wrapper: providers( connector ) } );

		const site = await result.current.mutateAsync( { name: 'Bakery', path: '/sites/bakery' } );
		notifySiteCreated( site );
		await expect(
			result.current.mutateAsync( { name: 'Shop', path: '/sites/shop' } )
		).rejects.toThrow();

		await waitFor( () =>
			expect(
				getVisibleToasts().map( ( { title, description } ) => [ title, description ] )
			).toEqual( [
				[ 'Site created: Bakery', undefined ],
				[ 'Couldn’t create site: Shop', 'Folder is not empty' ],
			] )
		);
	} );
} );

describe( 'useStartSite', () => {
	it.each( [
		{
			holder: { pid: 4321, name: 'node (server.js)', shortName: 'node' },
			title: 'node (server.js) is using port 80',
			label: 'Close and retry',
		},
		{
			holder: { pid: 4321, name: 'Another WordPress Studio site', isStudioSite: true },
			title: 'Another site is blocking startup',
			label: 'Try again',
		},
	] )( 'offers recovery for $title', async ( { holder, title, label } ) => {
		const site = makeSite( { id: 'port-site', running: false } );
		const connector = createFakeConnector( { sites: [ site ] } );
		connector.startSite.mockRejectedValueOnce(
			new PortConflictError( 'node (server.js) is using port 80', {
				port: 80,
				holder,
			} )
		);
		const { result } = renderHook( () => useStartSite(), { wrapper: providers( connector ) } );

		await expect( result.current.mutateAsync( site.id ) ).rejects.toThrow();
		const notice = getVisibleToasts().at( -1 )!;
		expect( notice ).toMatchObject( {
			title,
			action: { label },
		} );
		expect( notice.description ).toBeUndefined();
		await act( () => runNoticeAction( notice.action! ) );

		expect( connector.closePortHolder ).toHaveBeenCalledWith( 80, 4321 );
		await waitFor( () => expect( connector.startSite ).toHaveBeenCalledTimes( 2 ) );
		await waitFor( () => expect( getVisibleToasts() ).toHaveLength( 0 ) );
	} );

	it( 'explains a port conflict without an action when the holder is unknown', async () => {
		const site = makeSite( { id: 'hidden-holder', running: false } );
		const connector = createFakeConnector( { sites: [ site ] } );
		connector.startSite.mockRejectedValue(
			new PortConflictError( 'Another app is using port 443', { port: 443 } )
		);
		const { result } = renderHook( () => useStartSite(), { wrapper: providers( connector ) } );

		await expect( result.current.mutateAsync( site.id ) ).rejects.toThrow();

		expect( getVisibleToasts().at( -1 ) ).toMatchObject( {
			title: 'Failed to start site',
			description: 'Another app is using port 443',
		} );
		dismissToast( `start-${ site.id }` );
	} );

	it( 'shares one busy notice across start and stop attempts', async () => {
		const site = makeSite( { id: 'busy-site', operation: { kind: 'import', pid: 1234 } } );
		const connector = createFakeConnector( { sites: [ site ] } );
		connector.startSite.mockRejectedValue( new Error( 'Server could not listen' ) );
		connector.stopSite.mockRejectedValue( new Error( 'Busy' ) );
		const { result } = renderHook(
			() => ( { sites: useSites(), start: useStartSite(), stop: useStopSite() } ),
			{
				wrapper: providers( connector ),
			}
		);
		await waitFor( () => expect( result.current.sites.data ).toHaveLength( 1 ) );
		await expect( result.current.start.mutateAsync( site.id ) ).rejects.toThrow();
		expect( getVisibleToasts().at( -1 ) ).toMatchObject( {
			title: `${ site.name }: Importing`,
			description: 'Try starting the site again when this finishes.',
		} );
		await expect( result.current.stop.mutateAsync( site.id ) ).rejects.toThrow();
		expect( getVisibleToasts() ).toHaveLength( 1 );
		expect( getVisibleToasts()[ 0 ] ).toMatchObject( {
			title: `${ site.name }: Importing`,
			description: 'Try stopping the site again when this finishes.',
			intent: 'info',
		} );
	} );

	function renderMutations() {
		const connector = createFakeConnector();
		let releaseStop: () => void = () => {};
		connector.stopSite.mockImplementation(
			() =>
				new Promise< void >( ( resolve ) => {
					releaseStop = resolve;
				} )
		);
		const { result } = renderHook( () => ( { start: useStartSite(), stop: useStopSite() } ), {
			wrapper: providers( connector ),
		} );
		return { result, connector, releaseStop: () => releaseStop() };
	}

	it( 'starts and stops without a success toast', async () => {
		const { result, connector, releaseStop } = renderMutations();

		await result.current.start.mutateAsync( 'site-1' );
		const stopping = result.current.stop.mutateAsync( 'site-1' );
		await waitFor( () => expect( connector.stopSite ).toHaveBeenCalledWith( 'site-1' ) );
		releaseStop();
		await stopping;

		expect( connector.startSite ).toHaveBeenCalledWith( 'site-1' );
		expect( getVisibleToasts() ).toHaveLength( 0 );
	} );

	it( 'skips the start while a stop for the same site is in flight', async () => {
		const { result, connector, releaseStop } = renderMutations();

		void result.current.stop.mutateAsync( 'site-1' );
		await waitFor( () => expect( connector.stopSite ).toHaveBeenCalledWith( 'site-1' ) );

		await expect( result.current.start.mutateAsync( 'site-1' ) ).resolves.toBe( false );
		expect( connector.startSite ).not.toHaveBeenCalled();

		releaseStop();
	} );

	it( 'honors a stop clicked before the CLI reports startup and ignores a late start result', async () => {
		const site = { ...makeSite(), url: 'http://localhost:9010' };
		const connector = createFakeConnector( { sites: [ site ] } );
		let finish!: () => void;
		connector.startSite.mockImplementationOnce(
			() =>
				new Promise( ( resolve ) => {
					finish = () => resolve( { ...site, running: true } );
				} )
		);
		const { result } = renderHook(
			() => {
				useSyncSitesWithEvents();
				return { sites: useSites(), start: useStartSite(), stop: useStopSite() };
			},
			{ wrapper: providers( connector ) }
		);
		await waitFor( () => expect( result.current.sites.data ).toHaveLength( 1 ) );

		const starting = result.current.start.mutateAsync( site.id );
		await waitFor( () => expect( connector.startSite ).toHaveBeenCalledOnce() );
		const stopping = result.current.stop.mutateAsync( site.id );
		await waitFor( () => expect( result.current.stop.isPending ).toBe( true ) );
		expect( connector.stopSite ).not.toHaveBeenCalled();
		act( () =>
			connector.emit( 'onSiteEvent', {
				event: SITE_EVENTS.UPDATED,
				siteId: site.id,
				running: false,
				site: { ...site, operation: { kind: 'start', pid: 1, cancelRequested: false } },
			} )
		);
		await stopping;
		expect( connector.stopSite ).toHaveBeenCalledExactlyOnceWith( site.id );
		finish();
		await expect( starting ).resolves.toBe( false );
		await waitFor( () => expect( result.current.sites.data?.[ 0 ].running ).toBe( false ) );
	} );

	it( 'starts a different site while one is stopping', async () => {
		const { result, connector, releaseStop } = renderMutations();

		void result.current.stop.mutateAsync( 'site-1' );
		await waitFor( () => expect( connector.stopSite ).toHaveBeenCalledWith( 'site-1' ) );

		await expect( result.current.start.mutateAsync( 'site-2' ) ).resolves.toBe( true );
		expect( connector.startSite ).toHaveBeenCalledWith( 'site-2' );

		releaseStop();
	} );

	it( 'starts once the stop has settled', async () => {
		const { result, connector, releaseStop } = renderMutations();

		const stopping = result.current.stop.mutateAsync( 'site-1' );
		await waitFor( () => expect( connector.stopSite ).toHaveBeenCalledWith( 'site-1' ) );
		releaseStop();
		await stopping;

		await expect( result.current.start.mutateAsync( 'site-1' ) ).resolves.toBe( true );
		expect( connector.startSite ).toHaveBeenCalledWith( 'site-1' );
	} );
} );

it( 'keeps responsive mode off after stopping and restarting a site', async () => {
	const site = makeSite( { id: 'responsive-stop', running: true } );
	const connector = createFakeConnector( { sites: [ site ] } );
	updateResponsivePreview( site.id, { enabled: true } );
	const { result } = renderHook(
		() => ( {
			stop: useStopSite(),
			start: useStartSite(),
			responsive: useResponsivePreview( site.id ),
		} ),
		{ wrapper: providers( connector ) }
	);

	await act( async () => {
		await result.current.stop.mutateAsync( site.id );
		await result.current.start.mutateAsync( site.id );
	} );

	expect( result.current.responsive.enabled ).toBe( false );
} );

describe( 'useSyncSitesWithEvents', () => {
	it.each( [
		[ 'start', true ],
		[ 'stop', false ],
	] as const )(
		'shows the site a %s reports, before its release event, without refetching the list',
		async ( action, running ) => {
			const details = { ...makeSite(), url: 'http://localhost:9010', sortOrder: 1000 };
			const site = { ...details, running: ! running };
			const connector = createFakeConnector( { sites: [ site ] } );
			connector[ action === 'start' ? 'startSite' : 'stopSite' ].mockImplementation( async () => {
				// The event while the operation still holds the site. Its release
				// event can land after the command finishes.
				connector.emit( 'onSiteEvent', {
					event: SITE_EVENTS.UPDATED,
					siteId: site.id,
					site: { ...details, operation: { pid: 1, kind: action } },
					running,
				} );
				return { ...details, running };
			} );
			const { result } = renderHook(
				() => {
					useSyncSitesWithEvents();
					return { sites: useSites(), start: useStartSite(), stop: useStopSite() };
				},
				{ wrapper: providers( connector ) }
			);
			await waitFor( () => expect( result.current.sites.data ).toBeDefined() );

			await act( async () => {
				await result.current[ action ].mutateAsync( site.id );
			} );

			await waitFor( () =>
				expect( result.current.sites.data ).toEqual( [ { ...site, running } ] )
			);
			expect( connector.getSites ).toHaveBeenCalledTimes( 1 );
		}
	);

	it( 'refetches after an in-flight fetch that predates the event', async () => {
		const connector = createFakeConnector();
		const pendingFetches: Array< ( sites: SiteDetails[] ) => void > = [];
		connector.getSites.mockImplementation(
			() => new Promise< SiteDetails[] >( ( resolve ) => pendingFetches.push( resolve ) )
		);
		const { result } = renderHook(
			() => {
				useSyncSitesWithEvents();
				return useSites();
			},
			{ wrapper: providers( connector ) }
		);

		// The release event lands while the fetch is still reading the busy site.
		act( () => connector.emit( 'onSiteEvent', { event: 'site-operations-changed' } as never ) );
		await act( async () =>
			pendingFetches[ 0 ]( [ makeSite( { operation: { pid: 1, kind: 'import' } } ) ] )
		);
		await waitFor( () => expect( pendingFetches ).toHaveLength( 2 ) );
		await act( async () => pendingFetches[ 1 ]( [ makeSite() ] ) );

		await waitFor( () => expect( result.current.data?.[ 0 ].operation ).toBeUndefined() );
	} );
} );

describe( 'useSites', () => {
	function SitesError() {
		useSites();
		return <p>Couldn’t load sites</p>;
	}

	function SiteListShell() {
		const { isError } = useSites();
		return isError ? <SitesError /> : null;
	}

	it( 'keeps a failed list failed when another reader mounts', async () => {
		const connector = createFakeConnector();
		connector.getSites.mockRejectedValue( new Error( 'Registry unavailable' ) );

		render( <SiteListShell />, { wrapper: providers( connector ) } );

		await screen.findByText( 'Couldn’t load sites' );
		await act( () => new Promise( ( resolve ) => setTimeout( resolve, 100 ) ) );
		expect( screen.getByText( 'Couldn’t load sites' ) ).toBeInTheDocument();
		expect( connector.getSites ).toHaveBeenCalledTimes( 1 );
	} );
} );

describe( 'export notices', () => {
	it.each( [
		[ useExportFullSite, 'exportFullSite', 'Exporting site…', 'Site exported' ],
		[ useExportDatabase, 'exportDatabase', 'Exporting database…', 'Database exported' ],
	] as const )(
		'keeps %s progress through dismissal and unmount, then records one result',
		async ( useExport, method, progress, success ) => {
			const connector = createFakeConnector();
			let start!: () => void;
			let finish!: ( path: string ) => void;
			connector[ method ].mockImplementation( ( _siteId, options ) => {
				start = () => options?.onStarted?.();
				return new Promise( ( resolve ) => {
					finish = resolve;
				} );
			} );
			const view = renderHook( useExport, { wrapper: providers( connector ) } );
			act( () => view.result.current.mutate( 'site-1' ) );
			await waitFor( () => expect( start ).toBeDefined() );
			expect( getVisibleToasts() ).toHaveLength( 0 );
			act( start );
			expect( getVisibleToasts()[ 0 ] ).toMatchObject( {
				title: progress,
				processing: true,
				dismissible: true,
			} );
			const id = getVisibleToasts()[ 0 ].id;
			act( () => dismissToast( id ) );
			view.unmount();
			await act( async () => finish( '/tmp/ocean.zip' ) );
			expect( getVisibleToasts() ).toHaveLength( 1 );
			expect( getVisibleToasts()[ 0 ] ).toMatchObject( {
				id,
				title: success,
				intent: 'success',
				icon: method === 'exportDatabase' ? 'database' : undefined,
			} );
			expect( getVisibleToasts()[ 0 ].leaving ).not.toBe( true );
		}
	);

	it( 'keeps a cancelled destination picker quiet', async () => {
		const connector = createFakeConnector();
		connector.exportFullSite.mockResolvedValue( null );
		const view = renderHook( useExportFullSite, { wrapper: providers( connector ) } );
		await act( () => view.result.current.mutateAsync( 'site-1' ) );
		expect( getVisibleToasts() ).toHaveLength( 0 );
	} );

	it.each( [
		[
			useExportFullSite,
			'exportFullSite',
			new Error( 'ENOSPC: no space left on device' ),
			'Free up disk space to export this site',
		],
		[
			useExportDatabase,
			'exportDatabase',
			Object.assign( new Error( 'Write failed' ), { code: 'ENOSPC' } ),
			'Free up disk space to export this database',
		],
	] as const )(
		'shows a single actionable title when %s runs out of space',
		async ( useExport, method, error, title ) => {
			const connector = createFakeConnector();
			connector[ method ].mockRejectedValue( error );
			const view = renderHook( useExport, { wrapper: providers( connector ) } );
			await act( async () => {
				await expect( view.result.current.mutateAsync( 'site-1' ) ).rejects.toBe( error );
			} );
			expect( getVisibleToasts()[ 0 ] ).toMatchObject( {
				title,
				intent: 'error',
			} );
		}
	);

	it( 'replaces progress with a failure', async () => {
		const connector = createFakeConnector();
		connector.exportFullSite.mockImplementation( async ( _siteId, options ) => {
			options?.onStarted?.();
			throw new Error( 'Permission denied' );
		} );
		const view = renderHook( useExportFullSite, { wrapper: providers( connector ) } );
		await act( async () => {
			await expect( view.result.current.mutateAsync( 'site-1' ) ).rejects.toThrow(
				'Permission denied'
			);
		} );
		expect( getVisibleToasts() ).toHaveLength( 1 );
		expect( getVisibleToasts()[ 0 ] ).toMatchObject( {
			title: 'Failed to export site',
			description: 'Permission denied',
			intent: 'error',
		} );
	} );
} );
