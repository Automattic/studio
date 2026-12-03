import { loadDesignFrame } from '@/test/design-frame';
import { DESIGN_SYSTEM_PREVIEW_PATH } from '@studio/agent/protocol/chat-artifacts';
import { READ_ADMIN_BAR_VISIBILITY_SCRIPT } from '@studio/common/lib/preview-shortcuts-script';
import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useSyncExternalStore, type ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getVisibleToasts } from '@/data/app-messages';
import { useSites } from '@/data/queries/use-sites';
import { USER_PREFERENCES_QUERY_KEY } from '@/data/queries/use-user-preferences';
import { SessionUIProvider } from '@/data/use-session-ui';
import {
	changeAnnotation,
	getSiteAnnotations,
	pickAnnotation,
	stageAnnotations,
	setAnnotating,
	removeAnnotations,
	requestAnnotationReview,
} from '@/features/annotations';
import { createFakeConnector, makeSite } from '@/test/fake-connector';
import { renderWithProviders } from '@/test/render';
import { SiteHeaderActionsProvider } from '../site-header-actions';
import { setPreviewColorScheme } from './preview-browser-settings';
import { SitePreview } from './index';
import type { subscribePreviewOpenLink } from './preview-surface/webview';

type Runtime = 'browser' | 'desktop';
type Props = ComponentProps< typeof SitePreview >;

const REAL_USER_AGENT = window.navigator.userAgent;
const SITE_URL = 'http://localhost:9010';

afterEach( () => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
	Object.defineProperty( window.navigator, 'userAgent', {
		value: REAL_USER_AGENT,
		configurable: true,
	} );
} );

function createPropsStore( initial: Props ) {
	let props = initial;
	const listeners = new Set< () => void >();
	return {
		get: () => props,
		subscribe: ( listener: () => void ) => {
			listeners.add( listener );
			return () => listeners.delete( listener );
		},
		update: ( patch: Partial< Props > ) =>
			act( () => {
				props = { ...props, ...patch };
				listeners.forEach( ( listener ) => listener() );
			} ),
	};
}

function Harness( { store }: { store: ReturnType< typeof createPropsStore > } ) {
	const props = useSyncExternalStore( store.subscribe, store.get );
	const { data: sites } = useSites();
	const currentSite = sites?.find( ( site ) => site.id === props.site.id ) ?? props.site;
	return (
		<SiteHeaderActionsProvider host="panel">
			<SessionUIProvider>
				<SitePreview { ...props } site={ currentSite } />
			</SessionUIProvider>
		</SiteHeaderActionsProvider>
	);
}

async function renderPreview(
	runtime: Runtime,
	props: Partial< Props > = {},
	connector = createFakeConnector()
) {
	Object.defineProperty( window.navigator, 'userAgent', {
		value: runtime === 'desktop' ? `${ REAL_USER_AGENT } Electron/38.0.0` : REAL_USER_AGENT,
		configurable: true,
	} );
	vi.stubGlobal(
		'fetch',
		vi.fn( async () => new Response() )
	);
	vi.stubGlobal( 'ipcApi', { clearWebviewCache: vi.fn( async () => {} ) } );
	const site = makeSite( { id: 'one', port: 9010, running: true } );
	const store = createPropsStore( { site, path: '/', reloadNonce: 0, ...props } );
	const view = renderWithProviders( <Harness store={ store } />, { connector } );
	await screen.findByRole( 'complementary', { name: 'Panel' } );
	return { ...view, update: store.update };
}

type Guest = HTMLElement & {
	reload: ReturnType< typeof vi.fn >;
	loadURL: ReturnType< typeof vi.fn >;
	adminBarVisible: boolean;
};

function page() {
	return document.querySelector< HTMLElement >( 'iframe, webview' );
}

function guest( extra: Record< string, unknown > = {} ) {
	const element = document.querySelector( 'webview' ) as Guest;
	Object.assign( element, {
		loadURL: vi.fn( async () => {} ),
		reload: vi.fn(),
		adminBarVisible: false,
		executeJavaScript: vi.fn( async ( script: string ) =>
			script === READ_ADMIN_BAR_VISIBILITY_SCRIPT ? element.adminBarVisible : undefined
		),
		getWebContentsId: () => 42,
		...extra,
	} );
	return element;
}

async function openBrowserOptions( user: { keyboard: ( keys: string ) => Promise< void > } ) {
	act( () => screen.getByRole( 'button', { name: 'Browser options' } ).focus() );
	await user.keyboard( '{ArrowDown}' );
}

const frameNavigationIds = new WeakMap< HTMLElement, number >();

function finishLoading( runtime: Runtime ) {
	const element = page()!;
	if ( runtime === 'desktop' ) {
		fireEvent( element, new Event( 'did-finish-load' ) );
		fireEvent( element, new Event( 'did-stop-loading' ) );
	} else {
		const postMessage = vi.spyOn( ( element as HTMLIFrameElement ).contentWindow!, 'postMessage' );
		fireEvent.load( element );
		const init = postMessage.mock.calls
			.filter( ( [ message ] ) => message.type === 'studio:preview-shortcuts:init' )
			.at( -1 )!;
		frameNavigationIds.set( element, init[ 0 ].navigationId );
	}
}

it( 'keeps the page color until the next document reports its color', async () => {
	await renderPreview( 'browser' );
	finishLoading( 'browser' );
	const frame = page() as HTMLIFrameElement;
	const navigationId = frameNavigationIds.get( frame );
	const report = ( data: object ) =>
		fireEvent(
			window,
			new MessageEvent( 'message', { source: frame.contentWindow, origin: SITE_URL, data } )
		);
	report( { type: 'studio:preview:theme-color', color: '#3455c2', navigationId } );
	const toolbar = await screen.findByRole( 'toolbar', { name: 'Preview browser controls' } );
	expect( toolbar.parentElement ).toHaveAttribute( 'data-preview-theme' );
	expect( toolbar.closest( 'aside' )?.style.getPropertyValue( '--preview-theme-background' ) ).toBe(
		'#3455c2'
	);
	report( { type: 'studio:preview:navigating', navigationId } );
	expect( toolbar.parentElement ).toHaveAttribute( 'data-preview-theme' );
	report( { type: 'studio:preview:theme-color', color: '#abcdef', navigationId } );
	expect( toolbar.parentElement ).toHaveAttribute( 'data-preview-theme' );
	finishLoading( 'browser' );
	report( { type: 'studio:preview:theme-color', color: null, navigationId: navigationId! + 1 } );
	expect( toolbar.parentElement ).not.toHaveAttribute( 'data-preview-theme' );
} );

it( 'updates the recent-pages panel with the site color and restores its fallback', async () => {
	localStorage.setItem(
		'studio-preview-recent-locations:one',
		JSON.stringify( {
			version: 1,
			locations: [ { path: '/', label: SITE_URL, title: 'Home' } ],
		} )
	);
	const { user } = await renderPreview( 'browser' );
	finishLoading( 'browser' );
	const frame = page() as HTMLIFrameElement;
	const report = ( color: string | null ) =>
		fireEvent(
			window,
			new MessageEvent( 'message', {
				source: frame.contentWindow,
				origin: SITE_URL,
				data: {
					type: 'studio:preview:theme-color',
					color,
					navigationId: frameNavigationIds.get( frame ),
				},
			} )
		);
	report( '#480d1b' );
	expect( screen.getByRole( 'toolbar', { name: 'Preview browser controls' } ) ).toHaveAttribute(
		'data-color-scheme',
		'dark'
	);
	await user.click( screen.getByRole( 'textbox', { name: 'Address' } ) );
	const popup = await screen.findByRole( 'dialog', { name: 'Recent pages' } );
	expect( popup.style.getPropertyValue( '--preview-theme-background' ) ).toBe( '#480d1b' );
	expect( popup.parentElement ).toHaveAttribute( 'data-color-scheme', 'dark' );
	report( '#f4e5d4' );
	expect( popup.style.getPropertyValue( '--preview-theme-background' ) ).toBe( '#f4e5d4' );
	expect( popup.parentElement ).toHaveAttribute( 'data-color-scheme', 'light' );
	report( '#ffffff' );
	expect( popup.style.getPropertyValue( '--preview-theme-background' ) ).toBe( '' );
	expect( popup.parentElement ).not.toHaveAttribute( 'data-color-scheme' );
	report( '#480d1b' );
	expect( popup.style.getPropertyValue( '--preview-theme-background' ) ).toBe( '#480d1b' );
	report( null );
	expect( popup.style.getPropertyValue( '--preview-theme-background' ) ).toBe( '' );
	localStorage.removeItem( 'studio-preview-recent-locations:one' );
} );

it( 'themes browser tooltips and keeps device toolbar tooltips in the app theme', async () => {
	const { user } = await renderPreview( 'browser', {
		site: makeSite( { id: 'themed-tooltip', port: 9010, running: true } ),
	} );
	finishLoading( 'browser' );
	const frame = page() as HTMLIFrameElement;
	const report = ( color: string | null ) =>
		fireEvent(
			window,
			new MessageEvent( 'message', {
				source: frame.contentWindow,
				origin: SITE_URL,
				data: {
					type: 'studio:preview:theme-color',
					color,
					navigationId: frameNavigationIds.get( frame ),
				},
			} )
		);
	report( '#480d1b' );
	const reload = screen.getByRole( 'button', { name: 'Reload' } );
	await user.hover( reload );
	const tooltip = ( await screen.findByText( 'Reload' ) ).closest< HTMLElement >(
		'[data-slot="tooltip-content"]'
	)!;
	expect( tooltip.style.getPropertyValue( '--preview-theme-background' ) ).toBe( '#480d1b' );
	expect( tooltip ).toHaveAttribute( 'data-color-scheme', 'dark' );
	expect( tooltip.querySelector( 'kbd' ) ).toBeInTheDocument();
	report( '#f4e5d4' );
	expect( tooltip.style.getPropertyValue( '--preview-theme-background' ) ).toBe( '#f4e5d4' );
	expect( tooltip ).toHaveAttribute( 'data-color-scheme', 'light' );
	report( '#ffffff' );
	expect( tooltip.style.getPropertyValue( '--preview-theme-background' ) ).toBe( '' );
	expect( tooltip ).not.toHaveAttribute( 'data-color-scheme' );
	await user.unhover( reload );
	report( '#480d1b' );
	const annotate = screen.getByRole( 'button', { name: 'Annotate' } );
	await user.hover( annotate );
	const annotationTooltip = (
		await screen.findByText( 'Point to something you’d like to change.' )
	).closest< HTMLElement >( '[data-slot="tooltip-content"]' )!;
	expect( annotationTooltip.style.getPropertyValue( '--preview-theme-background' ) ).toBe(
		'#480d1b'
	);
	await user.unhover( annotate );
	await openBrowserOptions( user );
	await user.click( screen.getByRole( 'menuitem', { name: 'Show device toolbar' } ) );
	await user.hover( screen.getByRole( 'button', { name: 'Rotate to landscape' } ) );
	const deviceTooltip = ( await screen.findByText( 'Rotate to landscape' ) ).closest< HTMLElement >(
		'[data-slot="tooltip-content"]'
	)!;
	expect( deviceTooltip.style.getPropertyValue( '--preview-theme-background' ) ).toBe( '' );
	expect( deviceTooltip ).not.toHaveAttribute( 'data-color-scheme' );
} );

it.each( [ 'toolbar', 'host' ] )(
	'keeps the browser bar colored through a %s refresh',
	async ( source ) => {
		const { user, update } = await renderPreview( 'browser' );
		finishLoading( 'browser' );
		const original = page() as HTMLIFrameElement;
		const report = ( frame: HTMLIFrameElement, color: string | null ) =>
			fireEvent(
				window,
				new MessageEvent( 'message', {
					source: frame.contentWindow,
					origin: SITE_URL,
					data: {
						type: 'studio:preview:theme-color',
						color,
						navigationId: frameNavigationIds.get( frame ),
					},
				} )
			);
		report( original, '#3455c2' );
		const toolbar = await screen.findByRole( 'toolbar', { name: 'Preview browser controls' } );
		if ( source === 'toolbar' )
			await user.click( screen.getByRole( 'button', { name: 'Reload' } ) );
		else update( { reloadNonce: 1 } );
		await waitFor( () => expect( page() ).not.toBe( original ) );
		expect( toolbar.parentElement ).toHaveAttribute( 'data-preview-theme' );
		finishLoading( 'browser' );
		expect( toolbar.parentElement ).toHaveAttribute( 'data-preview-theme' );
		report( page() as HTMLIFrameElement, '#cc7744' );
		expect(
			toolbar.closest( 'aside' )?.style.getPropertyValue( '--preview-theme-background' )
		).toBe( '#cc7744' );
	}
);

function reportAdminBarVisibility( runtime: Runtime, visible: boolean, url?: string ) {
	const element = page()!;
	if ( runtime === 'desktop' ) {
		( element as Guest ).adminBarVisible = visible;
		const requested = ( element as Guest ).loadURL.mock.calls.at( -1 )?.[ 0 ] as string | undefined;
		const redirected = requested && new URL( requested ).searchParams.get( 'redirect_to' );
		const actualUrl = url ?? redirected;
		fireEvent(
			element,
			Object.assign( new Event( 'did-navigate' ), actualUrl ? { url: actualUrl } : {} )
		);
		fireEvent( element, new Event( 'did-stop-loading' ) );
	} else {
		if ( ! frameNavigationIds.has( element ) ) finishLoading( runtime );
		fireEvent(
			window,
			new MessageEvent( 'message', {
				source: ( element as HTMLIFrameElement ).contentWindow,
				origin: SITE_URL,
				data: {
					type: 'studio:preview:admin-bar-state',
					visible,
					url: url ?? ( element as HTMLIFrameElement ).src,
					navigationId: frameNavigationIds.get( element ),
				},
			} )
		);
	}
}

const clearWebviewCache = () =>
	( window as unknown as { ipcApi: { clearWebviewCache: ReturnType< typeof vi.fn > } } ).ipcApi
		.clearWebviewCache;
const isPageHidden = () => !! page()!.closest( '[data-loading]' );
const logo = () => document.querySelector( 'span[aria-hidden="true"][data-active]' );
const site = ( overrides: Partial< Props[ 'site' ] > = {} ) =>
	makeSite( { id: 'one', port: 9010, running: true, ...overrides } );
const address = () => screen.getByRole( 'textbox', { name: 'Address' } ) as HTMLInputElement;
const submit = ( value: string ) => {
	fireEvent.change( address(), { target: { value } } );
	fireEvent.submit( address().closest( 'form' )! );
};

describe( 'site preview', () => {
	it( 'attaches a screenshot of the current desktop preview without navigating it', async () => {
		const onAttachScreenshot = vi.fn();
		const { user } = await renderPreview( 'desktop', {
			path: '/about',
			onAttachScreenshot,
		} );
		const capturePage = vi.fn().mockResolvedValue( {
			isEmpty: () => false,
			toDataURL: () => 'data:image/png;base64,c2NyZWVuc2hvdA==',
		} );
		const webview = guest( { capturePage } );
		fireEvent( webview, new Event( 'dom-ready' ) );
		finishLoading( 'desktop' );
		expect( screen.queryByRole( 'button', { name: 'Take screenshot' } ) ).not.toBeInTheDocument();
		await openBrowserOptions( user );
		const button = screen.getByRole( 'menuitem', { name: 'Take screenshot' } );
		await waitFor( () => expect( button ).toBeEnabled() );

		await user.click( button );

		expect( capturePage ).toHaveBeenCalledOnce();
		expect( onAttachScreenshot ).toHaveBeenCalledExactlyOnceWith( 'one', expect.any( File ) );
		expect( onAttachScreenshot.mock.calls[ 0 ][ 1 ] ).toMatchObject( {
			name: expect.stringMatching( /^screenshot-.*\.png$/ ),
			type: 'image/png',
			size: 10,
		} );
		expect( webview.loadURL ).not.toHaveBeenCalled();
		expect( webview.reload ).not.toHaveBeenCalled();
	} );

	it( 'prevents duplicate screenshots and recovers from capture failures', async () => {
		const onAttachScreenshot = vi.fn();
		const { user } = await renderPreview( 'desktop', { onAttachScreenshot } );
		let reject!: ( error: Error ) => void;
		const capturePage = vi.fn( () => new Promise( ( _, fail ) => ( reject = fail ) ) );
		const webview = guest( { capturePage } );
		fireEvent( webview, new Event( 'dom-ready' ) );
		finishLoading( 'desktop' );
		await openBrowserOptions( user );
		const button = screen.getByRole( 'menuitem', { name: 'Take screenshot' } );
		await waitFor( () => expect( button ).toBeEnabled() );
		await user.click( button );
		await openBrowserOptions( user );
		const pending = screen.getByRole( 'menuitem', { name: 'Taking screenshot…' } );
		await user.click( pending );
		expect( capturePage ).toHaveBeenCalledOnce();
		expect( pending ).toHaveAttribute( 'aria-disabled', 'true' );
		expect( pending ).toHaveAttribute( 'aria-busy', 'true' );

		await act( async () => reject( new Error( 'Capture failed' ) ) );

		expect( onAttachScreenshot ).not.toHaveBeenCalled();
		expect( screen.getByRole( 'menuitem', { name: 'Take screenshot' } ) ).not.toHaveAttribute(
			'aria-disabled',
			'true'
		);
		expect( getVisibleToasts() ).toEqual(
			expect.arrayContaining( [
				expect.objectContaining( { title: 'Could not take screenshot' } ),
			] )
		);
	} );

	it( 'explains that screenshots need the desktop app in a regular browser', async () => {
		const { user } = await renderPreview( 'browser', { onAttachScreenshot: vi.fn() } );
		finishLoading( 'browser' );
		await openBrowserOptions( user );
		const button = await screen.findByRole( 'menuitem', { name: 'Take screenshot' } );
		expect( button ).toHaveAttribute( 'aria-disabled', 'true' );
		expect( button ).toHaveAttribute(
			'aria-description',
			'Screenshots are available in the desktop app.'
		);
	} );

	it.each( [ 'browser', 'desktop' ] as const )(
		'captures the %s thumbnail at desktop dimensions when the preview has size',
		async ( runtime ) => {
			const connector = createFakeConnector();
			await renderPreview( runtime, {}, connector );
			vi.useFakeTimers();
			const viewport = page()!.closest< HTMLElement >( 'div[class*="previewViewport"]' )!;
			let width = 0;
			Object.defineProperties( viewport, {
				clientWidth: { get: () => width },
				clientHeight: { get: () => 800 },
			} );
			Object.defineProperties( page()!, {
				clientWidth: { value: 400 },
				clientHeight: { value: 800 },
			} );
			if ( runtime === 'desktop' ) {
				guest();
				fireEvent( page()!, new Event( 'dom-ready' ) );
			}
			finishLoading( runtime );
			await act( async () => {
				await vi.advanceTimersByTimeAsync( 1000 );
			} );
			expect( connector.captureSitePreview ).not.toHaveBeenCalled();
			width = 600;
			finishLoading( runtime );
			await act( async () => {
				await vi.advanceTimersByTimeAsync( 1000 );
			} );
			expect( connector.captureSitePreview ).toHaveBeenCalledExactlyOnceWith(
				'one',
				expect.objectContaining( { width: 1040, height: 650 } )
			);
		}
	);

	it.each( [ 'browser', 'desktop' ] as const )(
		'keeps the %s page visible during loading, navigation, and reloads',
		async ( runtime ) => {
			const { update } = await renderPreview( runtime );
			if ( runtime === 'desktop' ) {
				guest();
				fireEvent( page()!, new Event( 'did-start-loading' ) );
			}
			expect( isPageHidden() ).toBe( false );
			if ( runtime === 'desktop' ) fireEvent( page()!, new Event( 'dom-ready' ) );
			finishLoading( runtime );
			await waitFor( () => expect( isPageHidden() ).toBe( false ) );
			update( { path: '/about' } );
			if ( runtime === 'desktop' ) {
				fireEvent( page()!, new Event( 'did-start-loading' ) );
			}
			expect( isPageHidden() ).toBe( false );
			finishLoading( runtime );
			update( { reloadNonce: 1 } );
			if ( runtime === 'desktop' ) {
				await waitFor( () => expect( ( page() as Guest ).reload ).toHaveBeenCalled() );
				fireEvent( page()!, new Event( 'did-start-loading' ) );
			}
			expect( isPageHidden() ).toBe( false );
			finishLoading( runtime );
			await waitFor( () => expect( isPageHidden() ).toBe( false ) );
		}
	);

	it( 'keeps desktop reload available when chat changes the navigation callbacks', async () => {
		const { update } = await renderPreview( 'desktop', { onPathChange: vi.fn() } );
		const webview = guest();
		fireEvent( webview, new Event( 'dom-ready' ) );
		finishLoading( 'desktop' );
		const onPathChange = vi.fn();
		update( { reloadNonce: 1, onPathChange } );
		await waitFor( () => expect( webview.reload ).toHaveBeenCalledOnce() );
		fireEvent(
			webview,
			Object.assign( new Event( 'did-navigate' ), { url: `${ SITE_URL }/page` } )
		);
		expect( onPathChange ).toHaveBeenCalledWith( '/page' );
		expect( document.querySelector( 'webview' ) ).toBe( webview );
	} );

	it.each( [ 'browser', 'desktop' ] as const )(
		'keeps startup loading mounted on %s until the server and page are ready',
		async ( runtime ) => {
			const { update } = await renderPreview( runtime, {
				site: makeSite( {
					id: 'one',
					port: 9010,
					running: false,
					operation: { pid: 1, kind: 'start' },
				} ),
			} );
			const loadingLogo = logo();
			const particles = document.querySelector( 'canvas' );
			expect( particles ).toBeInTheDocument();
			expect( logo() ).toBeInTheDocument();
			expect( page() ).toBeNull();
			expect( screen.getByText( 'Loading site preview' ) ).toBeInTheDocument();
			update( { site: makeSite( { id: 'one', port: 9010, running: true } ) } );
			expect( isPageHidden() ).toBe( true );
			expect( document.querySelector( 'canvas' ) ).toBe( particles );
			expect( logo() ).toBe( loadingLogo );
			expect( logo() ).toBeInTheDocument();
			expect( screen.getByText( 'Loading site preview' ) ).toBeInTheDocument();
			if ( runtime === 'desktop' ) {
				guest();
				fireEvent( page()!, new Event( 'dom-ready' ) );
				expect( screen.getByText( 'Loading site preview' ) ).toBeInTheDocument();
			}
			finishLoading( runtime );
			await waitFor( () =>
				expect( screen.queryByText( 'Loading site preview' ) ).not.toBeInTheDocument()
			);
			await waitFor( () => expect( logo() ).toBeNull() );
			expect( isPageHidden() ).toBe( false );
			expect( document.querySelectorAll( 'canvas' ) ).toHaveLength( 0 );
		}
	);

	it( 'keeps the page showing when a running site is started again', async () => {
		const { update } = await renderPreview( 'browser' );
		finishLoading( 'browser' );
		update( { site: site( { operation: { pid: 1, kind: 'start' } } ) } );
		update( { site: site() } );
		expect( isPageHidden() ).toBe( false );
	} );

	it( 'reports the guest URL and native history after navigation', async () => {
		const onPathChange = vi.fn();
		const { user } = await renderPreview( 'desktop', { onPathChange } );
		expect( fireEvent.contextMenu( screen.getByRole( 'button', { name: 'Back' } ) ) ).toBe( false );
		expect( screen.queryByRole( 'menu' ) ).not.toBeInTheDocument();
		const goBack = vi.fn();
		const webview = guest( {
			getURL: () => `${ SITE_URL }/about/`,
			canGoBack: () => true,
			canGoForward: () => false,
			goBack,
		} );
		fireEvent( webview, new Event( 'dom-ready' ) );
		fireEvent(
			webview,
			Object.assign( new Event( 'did-navigate' ), { url: `${ SITE_URL }/about/` } )
		);
		expect( onPathChange ).toHaveBeenLastCalledWith( '/about/' );
		expect( screen.queryByRole( 'menu' ) ).not.toBeInTheDocument();
		expect( screen.getByRole( 'button', { name: 'Forward', hidden: true } ) ).toHaveAttribute(
			'aria-disabled',
			'true'
		);
		await user.click( screen.getByRole( 'button', { name: 'Back' } ) );
		expect( goBack ).toHaveBeenCalledOnce();
	} );

	it( 'shows main-frame failures and provides retry', async () => {
		const { user } = await renderPreview( 'desktop' );
		const webview = guest();
		fireEvent( webview, new Event( 'dom-ready' ) );
		fireEvent(
			webview,
			Object.assign( new Event( 'did-fail-load' ), { errorCode: -102, isMainFrame: true } )
		);
		expect( screen.getByText( 'Browser could not load.' ) ).toBeVisible();
		await user.click( screen.getByRole( 'button', { name: 'Try again' } ) );
		await waitFor( () => expect( webview.reload ).toHaveBeenCalledOnce() );
	} );

	it( 'retries the design system query from the panel error', async () => {
		const connector = createFakeConnector();
		connector.getSiteDesign.mockRejectedValueOnce( new Error( 'Offline' ) );
		const { user } = await renderPreview(
			'browser',
			{ path: DESIGN_SYSTEM_PREVIEW_PATH },
			connector
		);
		expect( await screen.findByRole( 'alert' ) ).toHaveTextContent(
			'Design system could not load.'
		);
		await user.click( screen.getByRole( 'button', { name: 'Try again' } ) );
		expect(
			await screen.findByText( 'No design system is available for this theme.' )
		).toBeVisible();
		expect( screen.getByRole( 'button', { name: 'Annotate' } ) ).toBeDisabled();
		expect( connector.getSiteDesign ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'tags annotations on a Global Styles board with their source', async () => {
		const connector = createFakeConnector();
		connector.getSiteDesign.mockResolvedValue( {
			design: null,
			themeJson: { settings: { color: { palette: [ { slug: 'accent', color: '#bd5838' } ] } } },
		} );
		const { user } = await renderPreview(
			'browser',
			{ path: DESIGN_SYSTEM_PREVIEW_PATH },
			connector
		);
		const board = await loadDesignFrame();
		const [ swatch ] = await board.findAllByText( '#bd5838' );
		const annotate = screen.getByRole( 'button', { name: 'Annotate' } );
		await user.click( annotate );
		await user.click( swatch );
		expect( await screen.findByRole( 'textbox', { name: 'Describe the change' } ) ).toBeVisible();
		expect( getSiteAnnotations( 'one' ).notes ).toEqual( [
			expect.objectContaining( { path: DESIGN_SYSTEM_PREVIEW_PATH, designToken: 'colors.accent' } ),
		] );
		const noteId = getSiteAnnotations( 'one' ).editingId;
		const input = screen.getByRole( 'textbox', { name: 'Describe the change' } );
		await user.type( input, 'Change accent' );
		fireEvent.scroll( input );
		expect( input ).toBeVisible();
		await user.click( screen.getByRole( 'button', { name: 'Add annotation to batch' } ) );
		await user.click( swatch );
		expect( getSiteAnnotations( 'one' ).editingId ).toBe( noteId );
		await user.click( board.getByRole( 'heading', { name: 'Color' } ) );
		const { notes, editingId } = getSiteAnnotations( 'one' );
		expect( notes.find( ( note ) => note.id === editingId ) ).toMatchObject( {
			path: DESIGN_SYSTEM_PREVIEW_PATH,
			tag: 'h2',
			nearbyText: 'Color',
		} );
		expect( screen.getByRole( 'button', { name: 'Draw' } ) ).toBeEnabled();
		await user.click( screen.getByRole( 'button', { name: 'Discard annotations' } ) );
	} );

	it( 'asks the site whether a framed page is there, and retries when it is not', async () => {
		const { user } = await renderPreview( 'browser' );
		vi.mocked( fetch ).mockRejectedValueOnce( new TypeError( 'Failed to fetch' ) );
		finishLoading( 'browser' );
		await user.click( await screen.findByRole( 'button', { name: 'Try again' } ) );
		finishLoading( 'browser' );
		await waitFor( () =>
			expect( screen.queryByText( 'Browser could not load.' ) ).not.toBeInTheDocument()
		);
		expect( fetch ).toHaveBeenCalledWith( `${ SITE_URL }/`, expect.anything() );
	} );

	it( 'ignores aborted navigations and subframe errors', async () => {
		await renderPreview( 'desktop' );
		const webview = guest();
		fireEvent(
			webview,
			Object.assign( new Event( 'did-fail-load' ), { errorCode: -3, isMainFrame: true } )
		);
		fireEvent(
			webview,
			Object.assign( new Event( 'did-fail-load' ), { errorCode: -102, isMainFrame: false } )
		);
		expect( screen.queryByText( 'Browser could not load.' ) ).not.toBeInTheDocument();
	} );

	it( 'queues early reloads until the Electron guest is ready', async () => {
		const { update } = await renderPreview( 'desktop' );
		const webview = guest();
		update( { reloadNonce: 1 } );
		await act( async () => {} );
		expect( webview.reload ).not.toHaveBeenCalled();
		fireEvent( webview, new Event( 'dom-ready' ) );
		await waitFor( () => expect( webview.reload ).toHaveBeenCalledOnce() );
	} );
	it( 'never exposes the previous site URL, history actions, or late webview events', async () => {
		const first = makeSite( { id: 'one', port: 8001, running: true } );
		const second = makeSite( { id: 'two', port: 8002, running: true } );
		const { update } = await renderPreview( 'desktop', {
			site: first,
			onPathChange: ( path ) => update( { path } ),
		} );
		const back = () => screen.getByRole( 'button', { name: 'Back' } );
		const previousWebview = guest( {
			executeJavaScript: vi.fn( async () => '' ),
			canGoBack: () => true,
			canGoForward: () => false,
		} );
		fireEvent( previousWebview, new Event( 'dom-ready' ) );
		fireEvent(
			previousWebview,
			Object.assign( new Event( 'did-navigate' ), { url: 'http://localhost:8001/page' } )
		);
		expect( address() ).toHaveValue( 'http://localhost:8001/page' );
		expect( back() ).not.toHaveAttribute( 'aria-disabled', 'true' );
		update( { site: second, path: '/' } );
		expect( address() ).toHaveValue( 'http://localhost:8002' );
		expect( back() ).toHaveAttribute( 'aria-disabled', 'true' );
		fireEvent(
			previousWebview,
			Object.assign( new Event( 'did-navigate' ), { url: 'http://localhost:8001/late' } )
		);
		expect( address() ).toHaveValue( 'http://localhost:8002' );
		update( { site: first, path: '/' } );
		expect( address() ).toHaveValue( 'http://localhost:8001/page' );
		expect( back() ).toHaveAttribute( 'aria-disabled', 'true' );
	} );
} );

describe( 'site preview controls', () => {
	it( 'returns to the originally requested frame URL after in-page navigation', async () => {
		let updatePath: ( patch: Partial< Props > ) => void = () => {};
		const { update } = await renderPreview( 'browser', {
			onPathChange: ( path ) => updatePath( { path } ),
		} );
		updatePath = update;
		const initial = page();
		finishLoading( 'browser' );
		reportAdminBarVisibility( 'browser', false, `${ SITE_URL }/sample-page/` );
		expect( address() ).toHaveValue( `${ SITE_URL }/sample-page/` );
		expect( page() ).toBe( initial );

		submit( '/' );
		expect( page() ).not.toBe( initial );
		expect( page() ).toHaveAttribute( 'src', `${ SITE_URL }/` );
		finishLoading( 'browser' );
		reportAdminBarVisibility( 'browser', false );
		await waitFor( () =>
			expect( screen.queryByText( 'Loading site preview' ) ).not.toBeInTheDocument()
		);
	} );

	it( 'keeps the reloaded frame when Back or Forward follows a reload', async () => {
		const { user } = await renderPreview( 'browser' );
		await user.click( screen.getByRole( 'button', { name: 'Reload' } ) );
		const reloaded = page();
		fireEvent.keyDown( document.body, { key: '[', ctrlKey: true } );
		fireEvent.keyDown( document.body, { key: ']', ctrlKey: true } );
		expect( page() ).toBe( reloaded );
	} );

	it( 'reloads on the primary-modifier+R shortcut from the composer, but not from a dialog', async () => {
		await renderPreview( 'browser' );
		const composer = document.body.appendChild( document.createElement( 'textarea' ) );
		composer.focus();
		const initial = page();
		fireEvent.keyDown( composer, { key: 'r', ctrlKey: true } );
		const reloaded = page();
		expect( reloaded ).not.toBe( initial );
		fireEvent.keyDown( composer, { key: 'r', ctrlKey: true, shiftKey: true } );
		const aliasReloaded = page();
		expect( aliasReloaded ).not.toBe( reloaded );
		fireEvent.keyDown( composer, { key: 'r', ctrlKey: true, altKey: true } );
		const dialog = document.body.appendChild( document.createElement( 'div' ) );
		dialog.dataset.slot = 'dialog-content';
		fireEvent.keyDown( dialog, { key: 'r', ctrlKey: true } );
		expect( page() ).toBe( aliasReloaded );
		composer.remove();
		dialog.remove();
	} );

	it( 'shows loaded page titles and URLs as recent destinations', async () => {
		const { update } = await renderPreview( 'desktop', { path: '/about/' } );
		const webview = guest();
		fireEvent( webview, new Event( 'dom-ready' ) );
		fireEvent(
			webview,
			Object.assign( new Event( 'page-title-updated' ), { title: 'About the project' } )
		);
		update( { path: '/contact/' } );
		fireEvent(
			webview,
			Object.assign( new Event( 'page-title-updated' ), { title: 'Contact us' } )
		);
		fireEvent.click( screen.getByRole( 'textbox', { name: 'Address' } ) );
		expect(
			await screen.findByRole( 'option', { name: /About the project.*localhost:9010\/about\// } )
		).toBeVisible();
		expect(
			screen.getByRole( 'option', { name: /Contact us.*localhost:9010\/contact\// } )
		).toBeVisible();
		expect( screen.queryByRole( 'option', { name: 'WordPress Admin' } ) ).not.toBeInTheDocument();
	} );

	it( 'opens settings for the local site from its preview address bar', async () => {
		const { user, history, update } = await renderPreview( 'browser' );
		await user.click( screen.getByRole( 'button', { name: 'Site settings' } ) );
		await waitFor( () => {
			const search = new URLSearchParams( history.location.search );
			expect( search.get( 'settings' ) ).toBe( 'site' );
			expect( search.get( 'settingsSite' ) ).toBe( 'one' );
		} );

		update( { liveUrl: 'https://example.wordpress.com' } );
		expect( screen.queryByRole( 'button', { name: 'Site settings' } ) ).not.toBeInTheDocument();
	} );

	it( 'opens the front end externally logged out and WP Admin with auto-login', async () => {
		const connector = createFakeConnector();
		const { update, user } = await renderPreview(
			'browser',
			{ path: '/sample-page/', onPathChange: vi.fn() },
			connector
		);
		const open = () =>
			user.click( screen.getByRole( 'button', { name: 'Open this page in your browser' } ) );
		await open();
		expect( connector.openSiteUrl ).toHaveBeenLastCalledWith( 'one', '/sample-page/', {
			autoLogin: false,
		} );
		update( { path: '/wp-admin/' } );
		await open();
		expect( connector.openSiteUrl ).toHaveBeenLastCalledWith( 'one', '/wp-admin/', {
			autoLogin: true,
		} );
		expect( connector.trackEvent.mock.calls ).toEqual( [
			[ TRACKS_EVENTS.SITE_OPEN_IN_BROWSER, { browser: 'external' } ],
			[ TRACKS_EVENTS.SITE_OPEN_WP_ADMIN, { browser: 'external' } ],
		] );
	} );

	it.each( [
		[ '/about/', TRACKS_EVENTS.SITE_OPEN_IN_BROWSER ],
		[ '/wp-admin/', TRACKS_EVENTS.SITE_OPEN_WP_ADMIN ],
	] as const )( 'records a live preview opened externally at %s', async ( path, event ) => {
		const connector = createFakeConnector();
		const { user } = await renderPreview(
			'browser',
			{
				path,
				liveUrl: 'https://example.wordpress.com',
			},
			connector
		);
		await user.click( screen.getByRole( 'button', { name: 'Open this page in your browser' } ) );
		expect( connector.openExternalUrl ).toHaveBeenCalledExactlyOnceWith(
			`https://example.wordpress.com${ path }`
		);
		expect( connector.trackEvent ).toHaveBeenCalledExactlyOnceWith( event, {
			browser: 'external',
		} );
	} );

	it( 'navigates without dropping the cache when the path changes with the nonce', async () => {
		const { update } = await renderPreview( 'desktop' );
		const webview = guest();
		fireEvent( webview, new Event( 'dom-ready' ) );
		update( { path: '/about', reloadNonce: 1 } );
		await waitFor( () => expect( webview.loadURL ).toHaveBeenCalledWith( `${ SITE_URL }/about` ) );
		expect( webview.reload ).not.toHaveBeenCalled();
		expect( clearWebviewCache() ).not.toHaveBeenCalled();
	} );

	it( 'drops the cache and reloads in place after the preview navigated itself', async () => {
		const { update } = await renderPreview( 'desktop' );
		const webview = guest();
		fireEvent( webview, new Event( 'dom-ready' ) );
		fireEvent(
			webview,
			Object.assign( new Event( 'did-navigate' ), { url: `${ SITE_URL }/about` } )
		);
		update( { path: '/about' } );
		expect( webview.loadURL ).not.toHaveBeenCalled();
		update( { path: '/about', reloadNonce: 1 } );
		await waitFor( () => expect( webview.reload ).toHaveBeenCalledOnce() );
		expect( clearWebviewCache() ).toHaveBeenCalledWith( 42 );
		expect( webview.loadURL ).not.toHaveBeenCalled();
	} );
} );

describe( 'site email', () => {
	it( 'switches to the rendered email surface when the path changes', async () => {
		const { update } = await renderPreview( 'browser' );
		update( { path: 'studio:email' } );
		expect( await screen.findByText( 'Emails sent by your site appear here.' ) ).toBeVisible();
		expect(
			screen.queryByRole( 'toolbar', { name: 'Preview browser controls' } )
		).not.toBeInTheDocument();
	} );

	it( 'opens links to the site in the preview and other links in the browser', async () => {
		const connector = createFakeConnector( {
			emails: {
				one: [
					{
						id: '20261028-090000-000001-aaaaaa.eml',
						subject: 'Password Reset',
						from: null,
						to: [ { name: '', address: 'admin@example.com' } ],
						cc: [],
						replyTo: [],
						date: '2026-10-28T09:00:00.000Z',
						html: null,
						text: `${ SITE_URL }/wp-login.php?action=rp&key=abc\nhttps://wordpress.org/support/\n`,
						attachments: [],
						source: '',
					},
				],
			},
		} );
		const onPathChange = vi.fn();
		await renderPreview( 'browser', { path: 'studio:email', onPathChange }, connector );
		expect(
			screen.queryByRole( 'toolbar', { name: 'Preview browser controls' } )
		).not.toBeInTheDocument();
		expect( page() ).toBeNull();

		fireEvent.click( await screen.findByRole( 'option', { name: /Password Reset/ } ) );
		fireEvent.click( await screen.findByRole( 'link', { name: /wp-login\.php/ } ) );
		expect( onPathChange ).toHaveBeenLastCalledWith( '/wp-login.php?action=rp&key=abc' );

		fireEvent.click( screen.getByRole( 'link', { name: 'https://wordpress.org/support/' } ) );
		expect( connector.openExternalUrl ).toHaveBeenCalledWith( 'https://wordpress.org/support/' );
	} );

	it( 'restores browser controls when leaving the email tool', async () => {
		const { update } = await renderPreview( 'browser', { path: 'studio:email' } );
		expect(
			screen.queryByRole( 'toolbar', { name: 'Preview browser controls' } )
		).not.toBeInTheDocument();
		update( { path: '/' } );
		expect( screen.getByRole( 'toolbar', { name: 'Preview browser controls' } ) ).toBeVisible();
	} );
} );

describe( 'preview address bar', () => {
	it.each( [ 'browser', 'desktop' ] as const )(
		'hides the browser bar until startup finishes in %s',
		async ( runtime ) => {
			const { update } = await renderPreview( runtime, {
				site: site( { running: false, operation: { pid: 1, kind: 'start' } } ),
			} );
			expect(
				screen.queryByRole( 'toolbar', { name: 'Preview browser controls' } )
			).not.toBeInTheDocument();
			update( { site: site() } );
			expect(
				screen.queryByRole( 'toolbar', { name: 'Preview browser controls' } )
			).not.toBeInTheDocument();
			if ( runtime === 'desktop' ) guest();
			finishLoading( runtime );
			await waitFor( () => expect( address() ).toBeEnabled() );
		}
	);

	it( 'hides the browser bar once stopped and restores its path on restart', async () => {
		const stopping = { pid: 1, kind: 'stop' } as const;
		const { update } = await renderPreview( 'browser', {
			path: '/about/',
			site: site( { operation: stopping } ),
		} );
		expect( screen.getByRole( 'toolbar', { name: 'Preview browser controls' } ) ).toBeVisible();
		update( { site: site( { running: false, operation: stopping } ) } );
		expect(
			screen.queryByRole( 'toolbar', { name: 'Preview browser controls' } )
		).not.toBeInTheDocument();
		update( { site: site( { running: false } ) } );
		expect( screen.queryByText( 'Stopping site…' ) ).not.toBeInTheDocument();
		update( { site: site() } );
		expect( address() ).toHaveValue( `${ SITE_URL }/about/` );
	} );

	it( 'toggles the device toolbar from browser options', async () => {
		const { user } = await renderPreview( 'browser', {
			site: site( { id: 'address-responsive' } ),
		} );
		expect( screen.queryByRole( 'button', { name: 'Responsive mode' } ) ).not.toBeInTheDocument();
		await openBrowserOptions( user );
		await user.click( screen.getByRole( 'menuitem', { name: 'Show device toolbar' } ) );
		expect( screen.queryByRole( 'menu' ) ).not.toBeInTheDocument();
		expect( address() ).not.toHaveFocus();
		expect( screen.queryByRole( 'dialog', { name: 'Recent pages' } ) ).not.toBeInTheDocument();
		expect( screen.getByRole( 'toolbar', { name: 'Responsive preview' } ) ).toBeInTheDocument();
		await openBrowserOptions( user );
		await user.click( screen.getByRole( 'menuitem', { name: 'Hide device toolbar' } ) );
		expect( address() ).not.toHaveFocus();
		expect(
			screen.queryByRole( 'toolbar', { name: 'Responsive preview' } )
		).not.toBeInTheDocument();
	} );

	it( 'keeps root addresses stable after loading and preserves page paths', async () => {
		const { update } = await renderPreview( 'browser', { path: '' } );
		const input = address();
		update( { path: '/' } );
		expect( input ).toHaveValue( SITE_URL );
		for ( const path of [ '/about/', '/?page=2', '/#section' ] ) {
			update( { path } );
			expect( input ).toHaveValue( SITE_URL + path );
		}
	} );

	it( 'opens database addresses in the desktop preview', async () => {
		const onPathChange = vi.fn();
		const connector = createFakeConnector();
		await renderPreview( 'desktop', { onPathChange }, connector );
		const path = '/phpmyadmin/index.php?route=/database/structure&db=wordpress';
		submit( path );
		expect( onPathChange ).toHaveBeenCalledWith( path );
		expect( connector.openSiteUrl ).not.toHaveBeenCalled();
		expect( connector.openExternalUrl ).not.toHaveBeenCalled();
	} );

	it( 'shows project tools in the stopped preview and restores the editable address when started', async () => {
		const { update } = await renderPreview( 'browser', { path: '/about/' } );
		expect( address() ).toHaveValue( `${ SITE_URL }/about/` );
		update( { site: site( { running: false } ) } );
		expect(
			screen.queryByRole( 'toolbar', { name: 'Preview browser controls' } )
		).not.toBeInTheDocument();
		expect( screen.getByRole( 'group', { name: 'Project tools' } ) ).toBeVisible();
		expect( screen.queryByRole( 'button', { name: 'Start site' } ) ).not.toBeInTheDocument();
		update( { site: site( { running: false, operation: { pid: 1, kind: 'settings' } } ) } );
		expect(
			screen.queryByRole( 'toolbar', { name: 'Preview browser controls' } )
		).not.toBeInTheDocument();
		update( { site: site() } );
		expect( address() ).toHaveValue( `${ SITE_URL }/about/` );
		expect( address() ).toBeEnabled();
		expect( screen.getByRole( 'button', { name: 'Browser options' } ) ).toBeInTheDocument();
		update( { site: site( { operation: { pid: 1, kind: 'stop' } } ) } );
		expect( screen.getByRole( 'toolbar', { name: 'Preview browser controls' } ) ).toBeVisible();
	} );

	it.each( [ 'browser', 'desktop' ] as const )(
		'starts a stopped %s preview from its shared Browser tool and removes the launcher while loading',
		async ( runtime ) => {
			let finish!: () => void;
			const pending = new Promise< void >( ( resolve ) => {
				finish = resolve;
			} );
			const connector = createFakeConnector( {}, { startSite: () => pending } );
			await renderPreview(
				runtime,
				{ site: site( { running: false } ), onPathChange: vi.fn() },
				connector
			);
			expect( screen.getByRole( 'button', { name: 'Browser B' } ) ).toBeVisible();
			expect( screen.getByRole( 'button', { name: 'Admin A' } ) ).toBeVisible();
			expect( screen.getByRole( 'button', { name: 'Database D' } ) ).toBeVisible();
			expect( screen.getByRole( 'button', { name: 'Email log E' } ) ).toBeVisible();
			fireEvent.click( screen.getByRole( 'button', { name: 'Browser B' } ) );
			await waitFor( () => expect( connector.startSite ).toHaveBeenCalledWith( 'one' ) );
			expect( screen.queryByRole( 'group', { name: 'Project tools' } ) ).not.toBeInTheDocument();
			await act( async () => finish() );
		}
	);

	it( 'selects the whole address on first pointer focus without overriding later clicks', async () => {
		await renderPreview( 'browser', { path: '/about/' } );
		const input = address();
		fireEvent.focus( input );
		expect( input.selectionStart ).toBe( 0 );
		expect( input.selectionEnd ).toBe( input.value.length );
		input.focus();
		input.setSelectionRange( 7, 7 );
		fireEvent.pointerDown( input, { button: 0 } );
		expect( input.selectionStart ).toBe( 7 );
		expect( input.selectionEnd ).toBe( 7 );
		fireEvent.pointerUp( input, { button: 0 } );
	} );
} );

describe( 'preview browser menu', () => {
	afterEach( () => {
		setPreviewColorScheme( 'system' );
		localStorage.removeItem( 'studio-preview-recent-locations:one' );
		localStorage.removeItem( 'studio-preview-recent-locations:other' );
		localStorage.removeItem( 'studio-test-keep' );
	} );

	it( 'follows the active site color and restores the default menu when it is unavailable', async () => {
		const { user } = await renderPreview( 'browser' );
		finishLoading( 'browser' );
		const frame = page() as HTMLIFrameElement;
		const report = ( color: string | null ) =>
			fireEvent(
				window,
				new MessageEvent( 'message', {
					source: frame.contentWindow,
					origin: SITE_URL,
					data: {
						type: 'studio:preview:theme-color',
						color,
						navigationId: frameNavigationIds.get( frame ),
					},
				} )
			);
		report( '#4a1018' );
		await openBrowserOptions( user );
		const trigger = screen.getByRole( 'button', { name: 'Browser options' } );
		expect( trigger ).toHaveAttribute( 'aria-expanded', 'true' );
		expect( trigger ).not.toHaveAttribute( 'data-toggle-highlight' );
		const menu = screen.getByRole( 'menu' );
		expect( menu.style.getPropertyValue( '--preview-theme-background' ) ).toBe( '#4a1018' );
		report( null );
		expect( trigger ).not.toHaveAttribute( 'data-toggle-highlight' );
		expect( menu.style.getPropertyValue( '--preview-theme-background' ) ).toBe( '' );
	} );

	it( 'uses the app theme while the device toolbar is open and restores the site color afterward', async () => {
		const { user } = await renderPreview( 'browser', {
			site: makeSite( { id: 'themed-device', port: 9010, running: true } ),
		} );
		finishLoading( 'browser' );
		const frame = page() as HTMLIFrameElement;
		const report = ( color: string ) =>
			fireEvent(
				window,
				new MessageEvent( 'message', {
					source: frame.contentWindow,
					origin: SITE_URL,
					data: {
						type: 'studio:preview:theme-color',
						color,
						navigationId: frameNavigationIds.get( frame ),
					},
				} )
			);
		report( '#4a1018' );
		const toolbar = screen.getByRole( 'toolbar', { name: 'Preview browser controls' } );
		expect( toolbar.parentElement ).toHaveAttribute( 'data-preview-theme' );
		await openBrowserOptions( user );
		await user.click( screen.getByRole( 'menuitem', { name: 'Show device toolbar' } ) );
		expect( toolbar.parentElement ).not.toHaveAttribute( 'data-preview-theme' );
		expect( toolbar ).not.toHaveAttribute( 'data-color-scheme' );
		expect(
			toolbar.closest( 'aside' )?.style.getPropertyValue( '--preview-theme-background' )
		).toBe( '' );
		await user.click( await screen.findByRole( 'button', { name: /^Responsive$/ } ) );
		expect(
			( await screen.findByRole( 'menu' ) ).style.getPropertyValue( '--preview-theme-background' )
		).toBe( '' );
		await user.keyboard( '{Escape}' );
		await openBrowserOptions( user );
		expect(
			screen.getByRole( 'menu' ).style.getPropertyValue( '--preview-theme-background' )
		).toBe( '' );
		await user.keyboard( '{Escape}' );
		report( '#3455c2' );
		expect( toolbar.parentElement ).not.toHaveAttribute( 'data-preview-theme' );
		await user.click( screen.getByRole( 'button', { name: 'Hide device toolbar' } ) );
		expect( toolbar.parentElement ).toHaveAttribute( 'data-preview-theme' );
		expect(
			toolbar.closest( 'aside' )?.style.getPropertyValue( '--preview-theme-background' )
		).toBe( '#3455c2' );
	} );

	it( 'offers the compact menu actions and opens DevTools for the active preview', async () => {
		const width = vi.spyOn( HTMLElement.prototype, 'clientWidth', 'get' ).mockReturnValue( 400 );
		const { user } = await renderPreview( 'desktop', { onAttachScreenshot: vi.fn() } );
		width.mockRestore();
		const openWebviewDevTools = vi.fn().mockResolvedValue( undefined );
		vi.stubGlobal( 'ipcApi', { openWebviewDevTools } );
		guest();
		screen.getByRole( 'button', { name: 'Browser options' } ).focus();
		await user.keyboard( '{ArrowDown}' );
		expect( screen.getAllByRole( 'menuitem' ).map( ( item ) => item.textContent ) ).toEqual( [
			'Annotate',
			'Show admin bar',
			'Show device toolbar',
			'Take screenshot',
			'Developer tools',
			'Appearance',
			'Clear browsing data',
		] );
		expect(
			within( screen.getByRole( 'menu', { name: 'Browser options' } ) ).getByRole( 'separator' )
				.nextElementSibling
		).toHaveTextContent( 'Appearance' );
		await user.click( screen.getByRole( 'menuitem', { name: 'Developer tools' } ) );
		expect( openWebviewDevTools ).toHaveBeenCalledExactlyOnceWith( 42 );
	} );

	it( 'keeps reload in the toolbar and opens the current page externally', async () => {
		const connector = createFakeConnector( { preferences: { browser: 'safari' } } );
		const { user } = await renderPreview( 'desktop', { path: '/about/' }, connector );
		const preview = guest();
		fireEvent( preview, new Event( 'dom-ready' ) );
		expect( address().closest( 'form' ) ).not.toContainElement(
			screen.getByRole( 'button', { name: 'Browser options' } )
		);
		await user.click( screen.getByRole( 'button', { name: 'Reload' } ) );
		await waitFor( () => expect( clearWebviewCache() ).toHaveBeenCalledWith( 42 ) );
		expect( preview.reload ).toHaveBeenCalledOnce();
		await user.click( screen.getByRole( 'button', { name: 'Open this page in your browser' } ) );
		expect( connector.openSiteUrl ).toHaveBeenCalledWith( 'one', '/about/', { autoLogin: false } );
	} );

	it( 'changes the preview appearance without changing Studio preferences', async () => {
		const connector = createFakeConnector();
		const { user } = await renderPreview( 'desktop', {}, connector );
		const setWebviewColorScheme = vi.fn().mockResolvedValue( undefined );
		vi.stubGlobal( 'ipcApi', { setWebviewColorScheme } );
		const preview = guest();
		fireEvent( preview, new Event( 'dom-ready' ) );
		screen.getByRole( 'button', { name: 'Browser options' } ).focus();
		await user.keyboard( '{ArrowDown}' );
		fireEvent.click( screen.getByRole( 'menuitem', { name: 'Appearance' } ) );
		fireEvent.click( await screen.findByRole( 'menuitemradio', { name: 'Dark' } ) );
		await waitFor( () => expect( setWebviewColorScheme ).toHaveBeenLastCalledWith( 42, 'dark' ) );
		expect( connector.setUserPreferences ).not.toHaveBeenCalled();
	} );

	it( 'clears browsing data immediately and removes only preview recent addresses', async () => {
		const { user } = await renderPreview( 'desktop' );
		const clearWebviewBrowsingData = vi.fn().mockResolvedValue( undefined );
		vi.stubGlobal( 'ipcApi', { clearWebviewBrowsingData } );
		guest();
		localStorage.setItem( 'studio-preview-recent-locations:one', '[]' );
		localStorage.setItem( 'studio-preview-recent-locations:other', '[]' );
		localStorage.setItem( 'studio-test-keep', 'preserve' );
		screen.getByRole( 'button', { name: 'Browser options' } ).focus();
		await user.keyboard( '{ArrowDown}' );
		await user.click( screen.getByRole( 'menuitem', { name: 'Clear browsing data' } ) );
		await waitFor( () => expect( clearWebviewBrowsingData ).toHaveBeenCalledExactlyOnceWith( 42 ) );
		expect( localStorage.getItem( 'studio-preview-recent-locations:one' ) ).toBeNull();
		expect( localStorage.getItem( 'studio-preview-recent-locations:other' ) ).toBeNull();
		expect( localStorage.getItem( 'studio-test-keep' ) ).toBe( 'preserve' );
		expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();
	} );

	it( 'does not offer Electron-only actions in the browser app', async () => {
		const { user } = await renderPreview( 'browser' );
		await openBrowserOptions( user );
		expect( screen.getByRole( 'menuitem', { name: /^(Show|Hide) admin bar$/ } ) ).toBeVisible();
		expect( screen.queryByRole( 'menuitem', { name: 'Developer tools' } ) ).not.toBeInTheDocument();
		expect( screen.queryByRole( 'menuitem', { name: 'Appearance' } ) ).not.toBeInTheDocument();
		expect(
			screen.getByRole( 'button', { name: 'Open this page in your browser' } )
		).toBeInTheDocument();
	} );

	it.each( [ 'browser', 'desktop' ] as const )(
		'disables the %s control until visibility is known and during navigation',
		async ( runtime ) => {
			const connector = createFakeConnector( { sites: [ site() ] } );
			const { user } = await renderPreview( runtime, {}, connector );
			const before = runtime === 'desktop' ? guest() : page()!;
			await openBrowserOptions( user );
			expect( screen.getByRole( 'menuitem', { name: /^(Show|Hide) admin bar$/ } ) ).toHaveAttribute(
				'aria-disabled',
				'true'
			);
			await user.keyboard( '{Escape}' );
			if ( runtime === 'desktop' ) fireEvent( before, new Event( 'dom-ready' ) );
			finishLoading( runtime );
			reportAdminBarVisibility( runtime, true );
			await openBrowserOptions( user );
			const hide = await screen.findByRole( 'menuitem', { name: 'Hide admin bar' } );
			if ( runtime === 'desktop' ) {
				fireEvent(
					before,
					Object.assign( new Event( 'did-start-navigation' ), {
						isMainFrame: true,
						isInPlace: false,
					} )
				);
				fireEvent( before, new Event( 'did-start-loading' ) );
			} else
				fireEvent(
					window,
					new MessageEvent( 'message', {
						source: ( before as HTMLIFrameElement ).contentWindow,
						origin: SITE_URL,
						data: {
							type: 'studio:preview:navigating',
							navigationId: frameNavigationIds.get( before ),
						},
					} )
				);
			expect( hide ).toHaveAttribute( 'aria-disabled', 'true' );
			fireEvent.click( hide );
			expect( connector.setSiteFrontendAdminBar ).not.toHaveBeenCalled();
		}
	);

	it( 'tracks iframe navigation through WP Admin and logout without remounting or remembering authentication pages', async () => {
		const connector = createFakeConnector( { sites: [ site() ] } );
		let updatePath: ( patch: Partial< Props > ) => void = () => {};
		const { user, update } = await renderPreview(
			'browser',
			{ onPathChange: ( path ) => updatePath( { path } ) },
			connector
		);
		updatePath = update;
		const before = page()!;
		finishLoading( 'browser' );
		for ( const path of [ '/wp-admin/', '/wp-login.php?action=logout&_wpnonce=example', '/' ] ) {
			reportAdminBarVisibility( 'browser', path === '/wp-admin/', `${ SITE_URL }${ path }` );
			expect( address() ).toHaveValue( `${ SITE_URL }${ path === '/' ? '' : path }` );
			expect( page() ).toBe( before );
			await openBrowserOptions( user );
			const adminBar = screen.getByRole( 'menuitem', { name: /^(Show|Hide) admin bar$/ } );
			if ( path === '/' ) expect( adminBar ).not.toHaveAttribute( 'aria-disabled', 'true' );
			else expect( adminBar ).toHaveAttribute( 'aria-disabled', 'true' );
			await user.keyboard( '{Escape}' );
		}
		await openBrowserOptions( user );
		expect( await screen.findByRole( 'menuitem', { name: 'Show admin bar' } ) ).toBeVisible();
		expect( connector.setSiteFrontendAdminBar ).not.toHaveBeenCalled();
		expect( localStorage.getItem( 'studio-preview-recent-locations:one' ) ?? '' ).not.toContain(
			'_wpnonce'
		);
	} );

	it( 'does not reload WP Admin when the Studio default changes', async () => {
		const { queryClient } = await renderPreview( 'desktop', {
			path: '/wp-admin/post.php?post=1&action=edit',
		} );
		const before = guest();
		fireEvent( before, new Event( 'dom-ready' ) );
		finishLoading( 'desktop' );
		await act( async () =>
			queryClient.setQueryData( USER_PREFERENCES_QUERY_KEY, ( current: object ) => ( {
				...current,
				hideFrontendAdminBar: true,
			} ) )
		);
		expect( before.loadURL ).not.toHaveBeenCalled();
		expect( before.reload ).not.toHaveBeenCalled();
	} );

	it.each( [
		[ 'browser', false ],
		[ 'desktop', false ],
		[ 'browser', true ],
		[ 'desktop', true ],
	] as const )(
		'saves a %s site override before navigating and can return to the default (hidden: %s)',
		async ( runtime, defaultHidden ) => {
			const connector = createFakeConnector( {
				sites: [ site() ],
				preferences: { hideFrontendAdminBar: defaultHidden },
			} );
			const defaultLabel = defaultHidden ? 'Hide admin bar' : 'Show admin bar';
			const overrideLabel = defaultHidden ? 'Show admin bar' : 'Hide admin bar';
			let finishSave = () => {};
			connector.setSiteFrontendAdminBar.mockImplementationOnce(
				( _siteId, hidden ) =>
					new Promise< void >( ( resolve ) => {
						finishSave = () => {
							connector.state.sites[ 0 ].hideFrontendAdminBar = hidden ?? undefined;
							resolve();
						};
					} )
			);
			const { user } = await renderPreview( runtime, {}, connector );
			const before = runtime === 'desktop' ? guest() : page()!;
			if ( runtime === 'desktop' ) fireEvent( before, new Event( 'dom-ready' ) );
			finishLoading( runtime );
			reportAdminBarVisibility( runtime, ! defaultHidden );
			await openBrowserOptions( user );
			await user.click( await screen.findByRole( 'menuitem', { name: overrideLabel } ) );
			await waitFor( () =>
				expect( connector.setSiteFrontendAdminBar ).toHaveBeenCalledWith( 'one', ! defaultHidden )
			);
			if ( runtime === 'desktop' ) expect( ( before as Guest ).reload ).not.toHaveBeenCalled();
			else expect( page() ).toBe( before );
			await act( async () => finishSave() );
			await waitFor( () => {
				if ( runtime !== 'desktop' ) {
					if ( defaultHidden ) expect( page() ).toBe( before );
					else expect( page() ).not.toBe( before );
				} else if ( defaultHidden )
					expect( ( before as Guest ).loadURL ).toHaveBeenCalledWith(
						expect.stringContaining( '/studio-auto-login?' )
					);
				else expect( ( before as Guest ).reload ).toHaveBeenCalledOnce();
			} );
			reportAdminBarVisibility( runtime, defaultHidden );
			await openBrowserOptions( user );
			await user.click( await screen.findByRole( 'menuitem', { name: defaultLabel } ) );
			await waitFor( () =>
				expect( connector.setSiteFrontendAdminBar ).toHaveBeenLastCalledWith( 'one', null )
			);
			reportAdminBarVisibility( runtime, ! defaultHidden );
			await openBrowserOptions( user );
			expect( await screen.findByRole( 'menuitem', { name: overrideLabel } ) ).toBeVisible();
		}
	);

	it.each( [ 'browser', 'desktop' ] as const )(
		'signs in from the logged-out %s Show action after saving',
		async ( runtime ) => {
			const connector = createFakeConnector( { sites: [ site() ] } );
			let finish = () => {};
			connector.setSiteFrontendAdminBar.mockImplementationOnce(
				() => new Promise< void >( ( resolve ) => ( finish = resolve ) )
			);
			const onPathChange = vi.fn();
			const path = '/sample-page/?preview=1#details';
			const { user } = await renderPreview( runtime, { path, onPathChange }, connector );
			const before = runtime === 'desktop' ? guest() : page()!;
			if ( runtime === 'desktop' ) fireEvent( before, new Event( 'dom-ready' ) );
			finishLoading( runtime );
			reportAdminBarVisibility( runtime, false );
			const postMessage =
				runtime === 'browser'
					? vi.spyOn( ( before as HTMLIFrameElement ).contentWindow!, 'postMessage' )
					: undefined;
			await openBrowserOptions( user );
			const show = await screen.findByRole( 'menuitem', { name: 'Show admin bar' } );
			await user.click( show );
			await waitFor( () =>
				expect( connector.setSiteFrontendAdminBar ).toHaveBeenCalledWith( 'one', null )
			);
			expect( onPathChange ).not.toHaveBeenCalled();
			if ( runtime === 'desktop' ) expect( ( before as Guest ).loadURL ).not.toHaveBeenCalled();
			else expect( page() ).toBe( before );
			await act( async () => finish() );
			if ( runtime === 'browser' ) {
				await waitFor( () =>
					expect( postMessage ).toHaveBeenCalledWith( { type: 'studio:preview:login' }, SITE_URL )
				);
				expect( onPathChange ).not.toHaveBeenCalled();
				expect( page() ).toBe( before );
				expect( page() ).toHaveAttribute( 'src', `${ SITE_URL }${ path }` );
				return;
			}
			await waitFor( () => expect( onPathChange ).toHaveBeenCalledOnce() );
			const loginUrl = new URL( onPathChange.mock.calls[ 0 ][ 0 ], SITE_URL );
			expect( loginUrl.pathname ).toBe( '/studio-auto-login' );
			expect( loginUrl.searchParams.get( 'redirect_to' ) ).toBe( `${ SITE_URL }${ path }` );
			await waitFor( () =>
				expect( ( before as Guest ).loadURL ).toHaveBeenCalledWith( loginUrl.toString() )
			);
			expect( ( before as Guest ).reload ).not.toHaveBeenCalled();
		}
	);

	it.each( [
		[ 'browser', 'site' ],
		[ 'desktop', 'site' ],
		[ 'browser', 'admin' ],
		[ 'desktop', 'admin' ],
		[ 'browser', 'collapsed' ],
		[ 'desktop', 'collapsed' ],
		[ 'browser', 'page' ],
		[ 'desktop', 'page' ],
	] as const )(
		'does not sign in after leaving the %s preview during a save (%s)',
		async ( runtime, destination ) => {
			const connector = createFakeConnector( {
				sites: [ site(), site( { id: 'two', name: 'Second site' } ) ],
			} );
			let finish = () => {};
			connector.setSiteFrontendAdminBar.mockImplementationOnce(
				() => new Promise< void >( ( resolve ) => ( finish = resolve ) )
			);
			const onPathChange = vi.fn();
			const { user, update } = await renderPreview( runtime, { onPathChange }, connector );
			const before = runtime === 'desktop' ? guest() : page()!;
			if ( runtime === 'desktop' ) fireEvent( before, new Event( 'dom-ready' ) );
			finishLoading( runtime );
			reportAdminBarVisibility( runtime, false );
			const postMessage =
				runtime === 'browser'
					? vi.spyOn( ( before as HTMLIFrameElement ).contentWindow!, 'postMessage' )
					: undefined;
			await openBrowserOptions( user );
			await user.click( await screen.findByRole( 'menuitem', { name: 'Show admin bar' } ) );
			await waitFor( () => expect( connector.setSiteFrontendAdminBar ).toHaveBeenCalledOnce() );
			update(
				destination === 'site'
					? { site: site( { id: 'two', name: 'Second site' } ) }
					: destination === 'admin'
					? { path: '/wp-admin/' }
					: destination === 'page'
					? { path: '/sample-page/' }
					: { collapsed: true }
			);
			await act( async () => finish() );
			expect( onPathChange ).not.toHaveBeenCalledWith(
				expect.stringContaining( '/studio-auto-login' )
			);
			if ( postMessage )
				expect( postMessage ).not.toHaveBeenCalledWith(
					{ type: 'studio:preview:login' },
					SITE_URL
				);
			expect( page()!.getAttribute( 'src' ) ).not.toContain( '/studio-auto-login' );
		}
	);

	it.each( [ 'browser', 'desktop' ] as const )(
		'reflects actual %s visibility across login without changing preferences',
		async ( runtime ) => {
			const connector = createFakeConnector( {
				sites: [ site( { hideFrontendAdminBar: false } ) ],
				preferences: { hideFrontendAdminBar: true },
			} );
			const { user } = await renderPreview( runtime, {}, connector );
			if ( runtime === 'desktop' ) {
				guest();
				fireEvent( page()!, new Event( 'dom-ready' ) );
			}
			finishLoading( runtime );
			reportAdminBarVisibility( runtime, false );
			await openBrowserOptions( user );
			await waitFor( () =>
				expect( screen.getByRole( 'menuitem', { name: 'Show admin bar' } ) ).toBeVisible()
			);
			reportAdminBarVisibility( runtime, true );
			await waitFor( () =>
				expect( screen.getByRole( 'menuitem', { name: 'Hide admin bar' } ) ).toBeVisible()
			);
			expect( connector.setSiteFrontendAdminBar ).not.toHaveBeenCalled();
			expect( connector.setUserPreferences ).not.toHaveBeenCalled();
			expect( connector.state.sites[ 0 ].hideFrontendAdminBar ).toBe( false );
			expect( page()!.getAttribute( 'src' ) ).not.toContain( '/studio-auto-login' );
		}
	);

	it.each( [ 'Show', 'Hide' ] )(
		'keeps the selected value and page intact when %s fails',
		async ( value ) => {
			const connector = createFakeConnector( {
				sites: [ site( { hideFrontendAdminBar: value === 'Show' } ) ],
			} );
			connector.setSiteFrontendAdminBar.mockRejectedValueOnce( new Error( 'Disk full' ) );
			const { user } = await renderPreview( 'browser', {}, connector );
			const before = page();
			reportAdminBarVisibility( 'browser', value === 'Hide' );
			await openBrowserOptions( user );
			await user.click( await screen.findByRole( 'menuitem', { name: `${ value } admin bar` } ) );
			await waitFor( () =>
				expect( getVisibleToasts() ).toContainEqual(
					expect.objectContaining( {
						title: 'Could not update the admin bar setting. Please try again.',
						intent: 'error',
					} )
				)
			);
			expect( page() ).toBe( before );
			await openBrowserOptions( user );
			expect(
				await screen.findByRole( 'menuitem', { name: `${ value } admin bar` } )
			).toBeVisible();
		}
	);

	it( 'applies a pending save to its original site after switching sites', async () => {
		const connector = createFakeConnector( {
			sites: [ site(), site( { id: 'two', name: 'Second site' } ) ],
		} );
		let finish = () => {};
		connector.setSiteFrontendAdminBar.mockImplementationOnce(
			() =>
				new Promise< void >( ( resolve ) => {
					finish = resolve;
				} )
		);
		const { user, update, queryClient } = await renderPreview( 'browser', {}, connector );
		reportAdminBarVisibility( 'browser', true );
		await openBrowserOptions( user );
		await user.click( await screen.findByRole( 'menuitem', { name: 'Hide admin bar' } ) );
		await waitFor( () =>
			expect( connector.setSiteFrontendAdminBar ).toHaveBeenCalledWith( 'one', true )
		);
		update( { site: site( { id: 'two', name: 'Second site' } ) } );
		await act( async () => finish() );
		await waitFor( () => {
			const sites = queryClient.getQueryData< Props[ 'site' ][] >( [ 'sites' ] );
			expect( sites?.find( ( site ) => site.id === 'one' )?.hideFrontendAdminBar ).toBe( true );
			expect( sites?.find( ( site ) => site.id === 'two' )?.hideFrontendAdminBar ).toBeUndefined();
		} );
	} );

	describe.each( [ 'browser', 'desktop' ] as const )( '%s unavailable pages', ( runtime ) => {
		it.each( [
			'/wp-admin/',
			'/wp-login.php',
			'/wp-login.php?action=logout&_wpnonce=test',
			'/wp-signup.php',
			'/wp-activate.php?key=test',
			'/studio-auto-login?redirect_to=http%3A%2F%2Flocalhost%3A9010%2F',
			'/phpmyadmin/',
		] )( 'keeps the admin bar control visible and disabled on %s', async ( path ) => {
			const connector = createFakeConnector();
			const { user } = await renderPreview( runtime, { path }, connector );
			await openBrowserOptions( user );
			const adminBar = screen.getByRole( 'menuitem', { name: /^(Show|Hide) admin bar$/ } );
			expect( adminBar ).toBeVisible();
			expect( adminBar ).toHaveAttribute( 'aria-disabled', 'true' );
			fireEvent.click( adminBar );
			expect( connector.setSiteFrontendAdminBar ).not.toHaveBeenCalled();
		} );
	} );

	it( 'does not offer browser controls for the rendered email surface', async () => {
		await renderPreview( 'desktop', { path: 'studio:email' } );
		expect( await screen.findByText( 'Emails sent by your site appear here.' ) ).toBeVisible();
		expect(
			screen.queryByRole( 'toolbar', { name: 'Preview browser controls' } )
		).not.toBeInTheDocument();
		expect( screen.queryByRole( 'button', { name: 'Browser options' } ) ).not.toBeInTheDocument();
	} );

	it( 'does not offer guest browser actions for the rendered design surface', async () => {
		const { user } = await renderPreview( 'desktop', { path: DESIGN_SYSTEM_PREVIEW_PATH } );
		await openBrowserOptions( user );
		expect( screen.getByRole( 'menuitem', { name: 'Show device toolbar' } ) ).toHaveAttribute(
			'aria-disabled',
			'true'
		);
		expect( screen.queryByRole( 'menuitem', { name: 'Developer tools' } ) ).not.toBeInTheDocument();
	} );
} );

it.each( [ 'browser', 'desktop' ] as const )(
	'reopens the email and format for a batched annotation in %s',
	async ( runtime ) => {
		const email = {
			id: 'reset.eml',
			subject: 'Password Reset',
			from: { name: 'WordPress', address: 'wordpress@localhost' },
			to: [],
			cc: [],
			replyTo: [],
			date: '2026-11-03T09:00:00.000Z',
			html: '<p>Email heading</p>',
			text: 'Email heading',
			attachments: [],
			source: 'Email heading',
		};
		const ids: string[] = [];
		act( () => {
			setAnnotating( 'one', true );
			for ( const part of [ 'text', 'html' ] as const ) {
				const id = pickAnnotation( 'one', {
					email: { id: email.id, subject: email.subject, part, paragraph: 0 },
					...( part === 'html' ? { selector: 'p' } : {} ),
				} )!;
				ids.push( id );
				changeAnnotation( 'one', id, { comment: `Update the ${ part } heading` } );
				stageAnnotations( 'one', [ id ], true );
			}
			setAnnotating( 'one', false );
		} );
		try {
			const onPathChange = vi.fn();
			const { update } = await renderPreview(
				runtime,
				{ onPathChange, onSendAnnotations: vi.fn() },
				createFakeConnector( { emails: { one: [ email ] } } )
			);
			for ( const part of [ 'text', 'html' ] as const ) {
				act( () => requestAnnotationReview( 'one', ids[ part === 'text' ? 0 : 1 ] ) );
				expect( onPathChange ).toHaveBeenLastCalledWith( 'studio:email' );
				update( { path: 'studio:email' } );
				await screen.findByRole( 'article', { name: 'Password Reset' } );
				expect(
					screen.getByRole( 'tab', { name: part === 'text' ? 'Text' : 'HTML' } )
				).toHaveAttribute( 'aria-selected', 'true' );
				if ( part === 'html' ) {
					const frame = screen.getByTitle< HTMLIFrameElement >( 'Email content' );
					frame.contentDocument!.body.innerHTML = email.html;
					fireEvent.load( frame );
				}
				expect( await screen.findByRole( 'textbox', { name: 'Describe the change' } ) ).toHaveValue(
					`Update the ${ part } heading`
				);
				update( { path: '/' } );
			}
		} finally {
			act( () => {
				removeAnnotations( 'one', ids );
				setAnnotating( 'one', false );
			} );
		}
	}
);

it.each( [ 'browser', 'desktop' ] as const )(
	'hides the visible admin bar through the existing setting when enabling the device toolbar in %s',
	async ( runtime ) => {
		const connector = createFakeConnector( { sites: [ site( { hideFrontendAdminBar: false } ) ] } );
		const { user } = await renderPreview( runtime, {}, connector );
		const frame = runtime === 'desktop' ? guest() : page()!;
		if ( runtime === 'desktop' ) fireEvent( frame, new Event( 'dom-ready' ) );
		finishLoading( runtime );
		reportAdminBarVisibility( runtime, true );
		await openBrowserOptions( user );
		await user.click( screen.getByRole( 'menuitem', { name: 'Show device toolbar' } ) );
		await waitFor( () =>
			expect( connector.setSiteFrontendAdminBar ).toHaveBeenCalledWith( 'one', true )
		);
		await openBrowserOptions( user );
		await user.click( screen.getByRole( 'menuitem', { name: 'Hide device toolbar' } ) );
		expect( connector.setSiteFrontendAdminBar ).toHaveBeenCalledTimes( 1 );
	}
);

describe( 'headless site preview', () => {
	const FRONTEND_URL = 'http://localhost:3999';
	const headless = ( overrides: Partial< Props[ 'site' ] > = {} ) =>
		site( {
			frontend: { path: '/sites/one/frontend', kind: 'static', framework: 'static', port: 3999 },
			...overrides,
		} );
	const visiblePage = () =>
		document.querySelector< HTMLElement >(
			'[class*="realmLayer"]:not([inert]) iframe, [class*="realmLayer"]:not([inert]) webview'
		);

	it( 'shows the frontend app on its own origin and WordPress on the site’s', async () => {
		const { update } = await renderPreview( 'browser', {
			site: headless(),
			path: `${ FRONTEND_URL }/blog/`,
			onPathChange: vi.fn(),
		} );
		expect( visiblePage() ).toHaveAttribute( 'src', `${ FRONTEND_URL }/blog/` );
		expect( address() ).toHaveValue( `${ FRONTEND_URL }/blog/` );

		update( { path: '/' } );
		expect( visiblePage() ).toHaveAttribute( 'src', `${ SITE_URL }/` );
		expect( address() ).toHaveValue( SITE_URL );

		update( { path: `${ FRONTEND_URL }/blog/` } );
		expect( visiblePage() ).toHaveAttribute( 'src', `${ FRONTEND_URL }/blog/` );
	} );

	it( 'opens a stopped headless site’s tools on the frontend app and on WordPress', async () => {
		const onPathChange = vi.fn();
		const { user } = await renderPreview( 'browser', {
			site: headless( { running: false } ),
			path: `${ FRONTEND_URL }/`,
			onPathChange,
		} );
		const tools = screen.getByRole( 'group', { name: 'Project tools' } );
		expect( within( tools ).getByRole( 'button', { name: 'WordPress B' } ) ).toBeVisible();
		expect( within( tools ).getByRole( 'button', { name: 'Admin A' } ) ).toBeVisible();
		await user.click( within( tools ).getByRole( 'button', { name: 'Frontend app F' } ) );
		expect( onPathChange ).toHaveBeenLastCalledWith( `${ FRONTEND_URL }/` );
	} );

	it( 'resolves typed paths within the frontend app, and WordPress tools on WordPress', async () => {
		const onPathChange = vi.fn();
		await renderPreview( 'browser', {
			site: headless(),
			path: `${ FRONTEND_URL }/`,
			onPathChange,
		} );
		submit( '/about/' );
		expect( onPathChange ).toHaveBeenLastCalledWith( `${ FRONTEND_URL }/about/` );
		submit( '/wp-admin/' );
		expect( onPathChange ).toHaveBeenLastCalledWith(
			`/studio-auto-login?redirect_to=${ encodeURIComponent( `${ SITE_URL }/wp-admin/` ) }`
		);
	} );

	it( 'follows links between the two origins to the surface that shows each', async () => {
		const onPathChange = vi.fn();
		const { update } = await renderPreview( 'desktop', {
			site: headless(),
			path: `${ FRONTEND_URL }/`,
			onPathChange,
		} );
		expect( visiblePage()?.getAttribute( 'src' ) ).toBe( `${ FRONTEND_URL }/` );
		const app = guest( { getURL: () => `${ SITE_URL }/wp-admin/` } );
		fireEvent( app, new Event( 'dom-ready' ) );
		fireEvent(
			app,
			Object.assign( new Event( 'did-navigate' ), { url: `${ SITE_URL }/wp-admin/` } )
		);
		expect( onPathChange ).toHaveBeenLastCalledWith( '/wp-admin/' );
		update( { path: '/wp-admin/' } );
		const wordpress = visiblePage()!;
		expect( wordpress ).not.toBe( app );
		expect( wordpress ).toHaveAttribute( 'src', `${ SITE_URL }/wp-admin/` );
	} );

	it( 'opens the frontend app externally on its own origin', async () => {
		const connector = createFakeConnector();
		const { user } = await renderPreview(
			'browser',
			{ site: headless(), path: `${ FRONTEND_URL }/about/`, onPathChange: vi.fn() },
			connector
		);
		await user.click( screen.getByRole( 'button', { name: 'Open this page in your browser' } ) );
		expect( connector.openSiteUrl ).toHaveBeenLastCalledWith( 'one', '/about/', {
			autoLogin: false,
			target: 'frontend',
		} );
	} );

	it( 'keeps the device toolbar available on the frontend app', async () => {
		const { user } = await renderPreview( 'browser', {
			site: headless(),
			path: `${ FRONTEND_URL }/`,
		} );
		await openBrowserOptions( user );
		const toggle = screen.getByRole( 'menuitem', { name: 'Show device toolbar' } );
		expect( toggle ).not.toHaveAttribute( 'aria-disabled', 'true' );
		await user.click( toggle );
		expect( screen.getByRole( 'toolbar', { name: 'Responsive preview' } ) ).toBeInTheDocument();
	} );

	it( 'opens a frontend app link in a background tab on the app’s origin', async () => {
		const subscribe = vi.fn(
			( _channel: string, _listener: Parameters< typeof subscribePreviewOpenLink >[ 0 ] ) =>
				() => {}
		);
		vi.stubGlobal( 'ipcListener', { subscribe } );
		await renderPreview( 'desktop', { site: headless(), path: `${ FRONTEND_URL }/` } );
		const source = guest();
		const sources = () =>
			Array.from( document.querySelectorAll( 'webview' ) )
				.map( ( view ) => view.getAttribute( 'src' ) )
				.sort();
		expect( sources() ).toEqual( [ `${ FRONTEND_URL }/` ] );
		act(
			() =>
				subscribe.mock.lastCall?.[ 1 ]( undefined, { guestId: 42, url: `${ FRONTEND_URL }/blog/` } )
		);
		expect( sources() ).toEqual( [ `${ FRONTEND_URL }/`, `${ FRONTEND_URL }/blog/` ] );
		expect( document.querySelector( '[data-active-tab] webview' ) ).toBe( source );
	} );
} );

it( 'opens native links only from the active same-site guest in a background tab', async () => {
	const subscribe = vi.fn(
		( _channel: string, _listener: Parameters< typeof subscribePreviewOpenLink >[ 0 ] ) => () => {}
	);
	vi.stubGlobal( 'ipcListener', { subscribe } );
	const { update } = await renderPreview( 'desktop' );
	const source = guest();
	const request = ( url: string, guestId = 42 ) => {
		const listener = subscribe.mock.lastCall?.[ 1 ];
		expect( listener ).toBeDefined();
		act( () => listener?.( undefined, { guestId, url } ) );
	};
	request( `${ SITE_URL }/wrong-guest/`, 43 );
	request( 'https://example.org/other-site/' );
	expect( document.querySelectorAll( 'webview' ) ).toHaveLength( 1 );
	request( `${ SITE_URL }/about/?from=preview#team` );
	expect( document.querySelectorAll( 'webview' ) ).toHaveLength( 2 );
	expect( document.querySelector( '[data-active-tab] webview' ) ).toBe( source );
	expect( screen.getByRole( 'textbox', { name: 'Address' } ) ).toHaveValue( SITE_URL );
	update( { collapsed: true } );
	request( `${ SITE_URL }/collapsed/` );
	expect( document.querySelectorAll( 'webview' ) ).toHaveLength( 2 );
} );
