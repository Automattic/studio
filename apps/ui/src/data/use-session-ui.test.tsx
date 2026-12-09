import { DESIGN_SYSTEM_PREVIEW_PATH } from '@studio/agent/protocol/chat-artifacts';
import { SITE_EVENTS } from '@studio/common/lib/cli-events';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { ConnectorProvider } from '@/data/core';
import {
	SessionUIProvider,
	useSessionPreviewUI,
	useSessionUIDispatch,
	useShowWorkspace,
	useSiteChatHidden,
	useWorkspacePanel,
} from '@/data/use-session-ui';
import { createFakeConnector } from '@/test/fake-connector';
import type { ReactNode } from 'react';

beforeEach( () => localStorage.clear() );

function wrapper( { children }: { children: ReactNode } ) {
	return (
		<ConnectorProvider connector={ createFakeConnector() }>
			<SessionUIProvider>{ children }</SessionUIProvider>
		</ConnectorProvider>
	);
}

describe( 'useSessionPreviewUI site switching', () => {
	it( 'opens a never-previewed site at home instead of the previous site path', () => {
		const { result } = renderHook( () => useSessionPreviewUI(), { wrapper } );

		act( () => result.current.setSite( 'site-a' ) );
		act( () => result.current.updatePath( '/about' ) );
		expect( result.current.path ).toBe( '/about' );

		act( () => result.current.setSite( 'site-b' ) );
		expect( result.current.path ).toBe( '/' );
		expect( result.current.siteId ).toBe( 'site-b' );
	} );

	it( 'restores each site last visited path when switching back', () => {
		const { result } = renderHook( () => useSessionPreviewUI(), { wrapper } );

		act( () => result.current.setSite( 'site-a' ) );
		act( () => result.current.updatePath( '/about' ) );
		act( () => result.current.setSite( 'site-b' ) );
		act( () => result.current.updatePath( '/blog' ) );

		act( () => result.current.setSite( 'site-a' ) );
		expect( result.current.path ).toBe( '/about' );

		act( () => result.current.setSite( 'site-b' ) );
		expect( result.current.path ).toBe( '/blog' );
	} );

	it( 'returns a stopped site to home while preserving other sites paths', () => {
		const connector = createFakeConnector();
		const { result } = renderHook( () => useSessionPreviewUI(), {
			wrapper: ( { children } ) => (
				<ConnectorProvider connector={ connector }>
					<SessionUIProvider>{ children }</SessionUIProvider>
				</ConnectorProvider>
			),
		} );
		act( () => result.current.setSite( 'site-a' ) );
		act( () => result.current.updatePath( '/about' ) );
		act( () => result.current.setSite( 'site-b' ) );
		act( () => result.current.updatePath( '/contact' ) );
		act( () =>
			connector.emit( 'onSiteEvent', {
				event: SITE_EVENTS.UPDATED,
				siteId: 'site-a',
				running: false,
			} )
		);
		expect( result.current.path ).toBe( '/contact' );
		act( () => result.current.setSite( 'site-a' ) );
		expect( result.current.path ).toBe( '/' );
		act( () =>
			connector.emit( 'onSiteEvent', {
				event: SITE_EVENTS.UPDATED,
				siteId: 'site-a',
				running: true,
			} )
		);
		expect( result.current.path ).toBe( '/' );
	} );

	it( 'keeps the path when the previewed site is unchanged', () => {
		const { result } = renderHook( () => useSessionPreviewUI(), { wrapper } );

		act( () => result.current.setSite( 'site-a' ) );
		act( () => result.current.updatePath( '/contact' ) );

		act( () => result.current.setSite( 'site-a' ) );
		expect( result.current.path ).toBe( '/contact' );
	} );
} );

describe( 'useSessionPreviewUI agent reloads', () => {
	function renderPreview() {
		return renderHook(
			() => ( { preview: useSessionPreviewUI(), dispatch: useSessionUIDispatch() } ),
			{ wrapper }
		);
	}

	it( 'reloads the current page in place, without opening a closed panel', () => {
		const { result } = renderPreview();
		act( () => result.current.preview.setSite( 'site-a' ) );
		act( () => result.current.preview.updatePath( DESIGN_SYSTEM_PREVIEW_PATH ) );
		act( () => result.current.preview.setOpen( false ) );
		const before = result.current.preview.reloadNonce;

		act( () => result.current.dispatch( { type: 'preview/reload' } ) );
		expect( result.current.preview.reloadNonce ).toBe( before + 1 );
		expect( result.current.preview.path ).toBe( DESIGN_SYSTEM_PREVIEW_PATH );
		expect( result.current.preview.open ).toBe( false );
	} );

	it( 'navigates a closed panel to the design system and opens it', () => {
		const { result } = renderPreview();
		act( () => result.current.preview.setSite( 'site-a' ) );
		act( () => result.current.preview.setOpen( false ) );

		act( () => result.current.preview.navigate( DESIGN_SYSTEM_PREVIEW_PATH ) );
		expect( result.current.preview.path ).toBe( DESIGN_SYSTEM_PREVIEW_PATH );
		expect( result.current.preview.open ).toBe( true );
	} );
} );

it( 'keeps manual layouts only for the current app session', () => {
	const view = renderHook( () => useSessionPreviewUI(), { wrapper } );
	act( () => view.result.current.setSite( 'a', { running: true } ) );
	act( () => view.result.current.setOpen( false ) );
	act( () => view.result.current.setSite( 'b', { running: true } ) );
	expect( view.result.current.open ).toBe( true );
	act( () => view.result.current.setChatHidden( true ) );
	act( () => view.result.current.setSite( 'a', { running: true } ) );
	expect( view.result.current.open ).toBe( false );
	act( () => view.result.current.setSite( 'b', { running: true } ) );
	expect( view.result.current.chatHidden ).toBe( true );
	expect( localStorage.length ).toBe( 0 );
	view.unmount();
	const reloaded = renderHook( () => useSessionPreviewUI(), { wrapper } );
	act( () => reloaded.result.current.setSite( 'a', { running: true } ) );
	expect( reloaded.result.current.open ).toBe( true );
	act( () => reloaded.result.current.setSite( 'b', { running: true } ) );
	expect( reloaded.result.current.chatHidden ).toBe( false );
} );

it.each( [ false, true ] )(
	'ignores saved preview layout when opening a site (running: %s)',
	( running ) => {
		localStorage.setItem( 'studio-ui-preview-open', 'false' );
		localStorage.setItem(
			'studio-ui-running-preview-layout',
			JSON.stringify( { open: true, chatHidden: true } )
		);
		localStorage.setItem( 'studio-ui-preview-open-by-site', JSON.stringify( { one: ! running } ) );
		localStorage.setItem( 'studio-ui-chat-hidden-by-site', JSON.stringify( { one: true } ) );
		const view = renderHook( () => useSessionPreviewUI(), { wrapper } );
		act( () => view.result.current.setSite( 'one', { running } ) );
		expect( view.result.current.open ).toBe( running );
		expect( view.result.current.chatHidden ).toBe( false );
	}
);

it.each( [ 'setOpen', 'toggle' ] as const )(
	'resets full view when hiding with %s',
	( control ) => {
		const view = renderHook( () => useSessionPreviewUI(), { wrapper } );
		act( () => view.result.current.setSite( 'one', { running: true } ) );
		act( () => view.result.current.setChatHidden( true ) );
		act( () =>
			control === 'toggle' ? view.result.current.toggle() : view.result.current.setOpen( false )
		);
		expect( view.result.current.open ).toBe( false );
		expect( view.result.current.chatHidden ).toBe( false );
		act( () => view.result.current.setOpen( true ) );
		expect( view.result.current.open ).toBe( true );
		expect( view.result.current.chatHidden ).toBe( false );
	}
);

it( "applies the panel's commands to the workspace on show", () => {
	const workspace = {
		routeSiteId: 'one',
		previewSiteId: 'one',
		supportsPreview: true,
		isLive: false,
		siteActive: true,
		loading: false,
		narrow: false,
	};
	const view = renderHook(
		() => {
			useShowWorkspace( workspace );
			return {
				preview: useSessionPreviewUI(),
				panel: useWorkspacePanel(),
				one: useSiteChatHidden( 'one' ),
				two: useSiteChatHidden( 'two' ),
			};
		},
		{ wrapper }
	);
	act( () => view.result.current.preview.setSite( 'one', { running: true } ) );
	expect( view.result.current.preview.open ).toBe( true );
	expect( view.result.current.one ).toBe( false );
	expect( view.result.current.two ).toBeNull();

	act( () => view.result.current.panel.toggleChat() );
	expect( view.result.current.one ).toBe( true );

	act( () => view.result.current.panel.closeSite( 'two' ) );
	expect( view.result.current.preview.open ).toBe( true );
	act( () => view.result.current.panel.closeSite( 'one' ) );
	expect( view.result.current.preview.open ).toBe( false );

	act( () => view.result.current.panel.toggle() );
	expect( view.result.current.preview.open ).toBe( true );
	expect( view.result.current.one ).toBe( false );
} );
