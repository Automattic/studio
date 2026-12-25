import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useContext } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WindowControlsCornerContext } from '@/data/host/use-window-controls-inset';
import { PANEL_CONTENT_WIDTH_STORAGE_KEY } from '@/data/resizable-panels';
import { SidebarCollapsedContext } from '@/data/use-sidebar-collapsed';
import { PanelSplitFrame } from './index';
import type { ComponentProps } from 'react';

const SITE_WIDTH_KEY = PANEL_CONTENT_WIDTH_STORAGE_KEY;

function CornerProbe( { testId }: { testId: string } ) {
	const inCorner = useContext( WindowControlsCornerContext );
	return <span data-testid={ testId } data-in-corner={ String( inCorner ) } />;
}

function getFrameRoot(): HTMLElement {
	const root = screen.getByTestId( 'content' ).parentElement?.parentElement;
	if ( ! root ) {
		throw new Error( 'PanelSplitFrame root not found' );
	}
	return root;
}

describe( 'PanelSplitFrame', () => {
	let getBoundingClientRectSpy: ReturnType< typeof vi.spyOn >;
	let frameWidth: number;

	beforeEach( () => {
		frameWidth = 1000;
		vi.stubGlobal( 'ResizeObserver', undefined );
		getBoundingClientRectSpy = vi
			.spyOn( HTMLElement.prototype, 'getBoundingClientRect' )
			.mockImplementation( () => ( {
				x: 0,
				y: 0,
				width: frameWidth,
				height: 700,
				top: 0,
				right: frameWidth,
				bottom: 700,
				left: 0,
				toJSON: () => ( {} ),
			} ) );
	} );

	afterEach( () => {
		getBoundingClientRectSpy.mockRestore();
		window.localStorage.removeItem( SITE_WIDTH_KEY );
		window.localStorage.removeItem( `${ PANEL_CONTENT_WIDTH_STORAGE_KEY }:one` );
		window.localStorage.removeItem( `${ PANEL_CONTENT_WIDTH_STORAGE_KEY }:two` );
		window.localStorage.removeItem( PANEL_CONTENT_WIDTH_STORAGE_KEY );
		vi.unstubAllGlobals();
	} );

	it( 'requests closing the panel on a double-click', () => {
		const onPanelClose = vi.fn();
		render( <PanelSplitFrame panelOpen panel={ () => <aside /> } onPanelClose={ onPanelClose } /> );
		const handle = screen.getByRole( 'separator', { name: 'Resize panel' } );

		fireEvent.mouseDown( handle, { detail: 1 } );
		fireEvent.mouseUp( document );
		expect( onPanelClose ).not.toHaveBeenCalled();

		fireEvent.mouseDown( handle, { detail: 2 } );
		expect( onPanelClose ).toHaveBeenCalledTimes( 1 );
	} );

	it.each( [
		{ end: 703, closed: null },
		{ end: 704, closed: 'panel' },
		{ end: 297, closed: null },
		{ end: 296, closed: 'chat' },
	] )( 'closes $closed only past the drag threshold at $end', ( { end, closed } ) => {
		window.localStorage.setItem( SITE_WIDTH_KEY, '480' );
		const onPanelClose = vi.fn();
		const onChatClose = vi.fn();
		render(
			<PanelSplitFrame
				panelOpen
				panel={ () => <aside /> }
				onPanelClose={ onPanelClose }
				onChatClose={ onChatClose }
			/>
		);
		fireEvent.mouseDown( screen.getByRole( 'separator' ), { button: 0, clientX: 480 } );
		fireEvent.mouseUp( document, { clientX: end } );
		expect( onPanelClose ).toHaveBeenCalledTimes( closed === 'panel' ? 1 : 0 );
		expect( onChatClose ).toHaveBeenCalledTimes( closed === 'chat' ? 1 : 0 );
		if ( closed ) expect( window.localStorage.getItem( SITE_WIDTH_KEY ) ).toBe( '480' );
		expect( document.body ).not.toHaveStyle( { cursor: 'col-resize' } );
	} );

	it( 'settles a drag to close chat and disables interaction immediately', async () => {
		const frame = ( hidden: boolean ) => (
			<PanelSplitFrame
				panelOpen
				chatHidden={ hidden }
				onChatClose={ () => rerender( frame( true ) ) }
				panel={ () => <aside /> }
			>
				<span data-testid="content">Content</span>
			</PanelSplitFrame>
		);
		const { rerender } = render( frame( false ) );
		const root = getFrameRoot();
		fireEvent.mouseDown( screen.getByRole( 'separator' ), { button: 0, clientX: 380 } );
		expect( root ).not.toHaveAttribute( 'data-panel-moving' );
		fireEvent.mouseUp( document, { clientX: 285 } );
		expect( root ).toHaveAttribute( 'data-panel-moving' );
		expect( screen.getByTestId( 'content' ).closest( '[inert]' ) ).not.toBeNull();
		await waitFor( () => expect( root ).not.toHaveAttribute( 'data-panel-moving' ) );
	} );

	it.each( [
		{ x: 320, property: '--chat-collapse', closed: 'chat' },
		{ x: 680, property: '--panel-collapse', closed: 'panel' },
	] )(
		'yields as the divider is pulled toward $closed and settles on release',
		async ( { x, property } ) => {
			const onClose = vi.fn();
			render(
				<PanelSplitFrame
					panelOpen
					panel={ () => <aside /> }
					onChatClose={ onClose }
					onPanelClose={ onClose }
				>
					<span data-testid="content">Content</span>
				</PanelSplitFrame>
			);
			const root = getFrameRoot();
			fireEvent.mouseDown( screen.getByRole( 'separator' ), { button: 0, clientX: 380 } );
			fireEvent.mouseMove( document, { clientX: x } );
			await waitFor( () => expect( root.style.getPropertyValue( property ) ).toBe( '0.1' ) );
			expect( root ).not.toHaveAttribute( 'data-panel-moving' );
			fireEvent.mouseUp( document, { clientX: x } );
			expect( onClose ).not.toHaveBeenCalled();
			expect( root.style.getPropertyValue( property ) ).toBe( '0' );
			expect( root ).toHaveAttribute( 'data-panel-moving' );
		}
	);

	it( 'switches layouts immediately, including reversals and site changes', () => {
		const frame = ( siteId: string | undefined, open: boolean ) => (
			<PanelSplitFrame siteId={ siteId } panelOpen={ open } panel={ () => <aside /> }>
				<span data-testid="content">Content</span>
			</PanelSplitFrame>
		);
		const { rerender } = render( frame( undefined, false ) );
		const root = getFrameRoot();
		rerender( frame( 'one', true ) );
		expect( root ).not.toHaveAttribute( 'data-panel-moving' );
		rerender( frame( 'two', true ) );
		expect( root ).not.toHaveAttribute( 'data-panel-moving' );
		rerender( frame( 'one', false ) );
		expect( root ).not.toHaveAttribute( 'data-panel-moving' );
		rerender( frame( 'one', true ) );
		expect( root ).not.toHaveAttribute( 'data-panel-moving' );
	} );

	describe( 'panel visibility', () => {
		function frame( site: string, open: boolean, chatHidden = false ) {
			return (
				<PanelSplitFrame
					siteId="one"
					panelOpen={ open }
					chatHidden={ chatHidden }
					panel={ ( { collapsed } ) => (
						<aside aria-label="Panel" data-collapsed={ collapsed }>
							{ site }
						</aside>
					) }
				>
					<span data-testid="content">Content</span>
				</PanelSplitFrame>
			);
		}

		it( 'updates both panes immediately and keeps the preview and resize handle mounted', () => {
			const { rerender } = render( frame( 'Ready', true ) );
			const panel = screen.getByRole( 'complementary' );
			const handle = screen.getByRole( 'separator', { name: 'Resize panel' } );
			const content = screen.getByTestId( 'content' );

			rerender( frame( 'Ready', true, true ) );
			expect( content.closest( '[aria-hidden="true"][inert]' ) ).not.toBeNull();
			expect( handle.closest( '[inert]' ) ).not.toBeNull();

			rerender( frame( 'Stopped', false ) );
			expect( content.closest( '[inert]' ) ).toBeNull();
			expect( panel ).toHaveTextContent( 'Stopped' );
			expect( panel ).toHaveAttribute( 'data-collapsed', 'true' );
			expect( panel.closest( '[aria-hidden="true"][inert]' ) ).not.toBeNull();
			expect( handle.closest( '[inert]' ) ).not.toBeNull();

			rerender( frame( 'Ready', true ) );
			expect( screen.getByRole( 'complementary' ) ).toBe( panel );
			expect( panel ).toHaveAttribute( 'data-collapsed', 'false' );
			expect( screen.getByRole( 'separator', { name: 'Resize panel' } ) ).toBe( handle );
			expect( handle.closest( '[inert]' ) ).toBeNull();
		} );

		it.each( [ 'pointer', 'keyboard' ] )(
			'can resize immediately after opening with %s',
			( input ) => {
				const { rerender } = render( frame( 'Ready', false ) );
				rerender( frame( 'Ready', true ) );
				const handle = screen.getByRole( 'separator', { name: 'Resize panel' } );
				if ( input === 'pointer' ) {
					fireEvent.mouseDown( handle, { button: 0, clientX: 380 } );
					fireEvent.mouseUp( document, { clientX: 420 } );
				} else {
					fireEvent.keyDown( handle, { key: 'ArrowRight' } );
				}
				expect( Number( handle.getAttribute( 'aria-valuenow' ) ) ).toBeLessThan( 620 );
			}
		);
	} );

	it( 'shares the resized width across sites and reloads without remounting the panel', () => {
		window.localStorage.setItem( `${ PANEL_CONTENT_WIDTH_STORAGE_KEY }:one`, '620' );
		const frame = ( siteId: string ) => (
			<PanelSplitFrame siteId={ siteId } panelOpen panel={ () => <aside aria-label="Panel" /> }>
				<span data-testid="content">Content</span>
			</PanelSplitFrame>
		);
		const { rerender, unmount } = render( frame( 'one' ) );
		expect( getFrameRoot() ).toHaveStyle( '--panel-frame-content-width: 380px' );
		const panel = screen.getByLabelText( 'Panel' );
		fireEvent.keyDown( screen.getByRole( 'separator' ), { key: 'ArrowRight' } );
		expect( localStorage.getItem( SITE_WIDTH_KEY ) ).toBe( '396' );
		rerender( frame( 'two' ) );
		expect( getFrameRoot() ).toHaveStyle( '--panel-frame-content-width: 396px' );
		expect( screen.getByLabelText( 'Panel' ) ).toBe( panel );
		fireEvent.keyDown( screen.getByRole( 'separator' ), { key: 'ArrowRight', shiftKey: true } );
		expect( localStorage.getItem( PANEL_CONTENT_WIDTH_STORAGE_KEY ) ).toBe( '436' );
		rerender( frame( 'one' ) );
		expect( getFrameRoot() ).toHaveStyle( '--panel-frame-content-width: 436px' );
		unmount();
		render( frame( 'two' ) );
		expect( getFrameRoot() ).toHaveStyle( '--panel-frame-content-width: 436px' );
		expect( screen.getByRole( 'separator', { name: 'Resize panel' } ) ).toHaveAttribute(
			'aria-valuenow',
			'564'
		);
	} );

	it( 'cancels a drag when switching sites without overwriting the shared width', () => {
		localStorage.setItem( SITE_WIDTH_KEY, '500' );
		const frame = ( siteId: string ) => (
			<PanelSplitFrame siteId={ siteId } panelOpen panel={ () => <aside /> }>
				<span data-testid="content">Content</span>
			</PanelSplitFrame>
		);
		const { rerender } = render( frame( 'one' ) );
		fireEvent.mouseDown( screen.getByRole( 'separator' ), { clientX: 500 } );
		rerender( frame( 'two' ) );
		fireEvent.mouseUp( document, { clientX: 620 } );
		expect( document.body ).not.toHaveStyle( { cursor: 'col-resize' } );
		expect( localStorage.getItem( SITE_WIDTH_KEY ) ).toBe( '500' );
		expect( localStorage.getItem( `${ PANEL_CONTENT_WIDTH_STORAGE_KEY }:two` ) ).toBeNull();
		expect( getFrameRoot() ).toHaveStyle( '--panel-frame-content-width: 500px' );
	} );

	it( 'keeps the content width stable as the window grows', async () => {
		render(
			<PanelSplitFrame siteId="one" panelOpen panel={ () => <aside aria-label="Panel" /> }>
				<span data-testid="content">Content</span>
			</PanelSplitFrame>
		);

		const root = getFrameRoot();
		await waitFor( () => {
			expect( root ).toHaveStyle( '--panel-frame-content-width: 380px' );
		} );

		frameWidth = 1120;
		fireEvent( window, new Event( 'resize' ) );

		expect( root ).toHaveStyle( '--panel-frame-content-width: 380px' );

		frameWidth = 1300;
		fireEvent( window, new Event( 'resize' ) );

		expect( root ).toHaveStyle( '--panel-frame-content-width: 380px' );
	} );

	describe( 'window controls corner', () => {
		function renderFrame(
			sidebarCollapsed: boolean,
			props: Partial< ComponentProps< typeof PanelSplitFrame > >
		) {
			render(
				<SidebarCollapsedContext.Provider value={ sidebarCollapsed }>
					<PanelSplitFrame siteId="one" panel={ () => <CornerProbe testId="panel" /> } { ...props }>
						<span data-testid="content">Content</span>
						<CornerProbe testId="chat" />
					</PanelSplitFrame>
				</SidebarCollapsedContext.Provider>
			);
			return {
				chat: screen.getByTestId( 'chat' ).dataset.inCorner,
				panel: screen.getByTestId( 'panel' ).dataset.inCorner,
			};
		}

		it( 'puts the chat in the corner when the panel is closed', () => {
			expect( renderFrame( true, {} ) ).toEqual( { chat: 'true', panel: 'false' } );
		} );

		it( 'puts the panel in the corner when it is open', () => {
			expect( renderFrame( true, { panelOpen: true } ) ).toEqual( {
				chat: 'false',
				panel: 'true',
			} );
		} );
	} );

	it( 'keeps panel space reserved when the first mount measurement is zero', () => {
		frameWidth = 0;

		render(
			<PanelSplitFrame siteId="one" panelOpen panel={ () => <aside aria-label="Panel" /> }>
				<span data-testid="content">Content</span>
			</PanelSplitFrame>
		);

		const root = getFrameRoot();
		expect( root ).toHaveStyle( '--panel-frame-content-width: 380px' );
		expect( screen.getByLabelText( 'Panel' ) ).toBeVisible();
	} );

	it( 'shows the preview over the full chat width below the split minimum', async () => {
		frameWidth = 719;

		render(
			<PanelSplitFrame
				siteId="one"
				panelOpen
				chatHidden
				panel={ () => <aside aria-label="Panel" /> }
			>
				<span data-testid="content">Content</span>
			</PanelSplitFrame>
		);

		await waitFor( () =>
			expect( getFrameRoot() ).toHaveStyle( '--panel-frame-content-width: 719px' )
		);
		expect( screen.getByLabelText( 'Panel' ) ).toBeVisible();
		expect( screen.queryByRole( 'separator' ) ).not.toBeInTheDocument();
	} );

	describe( 'keyboard and pointer resizing', () => {
		async function renderOpenAndSettle() {
			render(
				<PanelSplitFrame siteId="one" panelOpen panel={ () => <aside aria-label="Panel" /> }>
					<span data-testid="content">Content</span>
				</PanelSplitFrame>
			);
			await waitFor( () =>
				expect( getFrameRoot() ).toHaveStyle( '--panel-frame-content-width: 380px' )
			);
			return screen.getByRole( 'separator', { name: 'Resize panel' } );
		}

		it( 'collapses the panel to its minimum width on Home', async () => {
			const handle = await renderOpenAndSettle();
			fireEvent.keyDown( handle, { key: 'Home' } );
			expect( handle ).toHaveAttribute( 'aria-valuenow', '360' );
			expect( window.localStorage.getItem( SITE_WIDTH_KEY ) ).toBe( '640' );
		} );

		it( 'expands the panel to its maximum width on End', async () => {
			const handle = await renderOpenAndSettle();
			fireEvent.keyDown( handle, { key: 'End' } );
			expect( handle ).toHaveAttribute( 'aria-valuenow', '640' );
			expect( window.localStorage.getItem( SITE_WIDTH_KEY ) ).toBe( '360' );
		} );

		it( 'steps the panel width with arrow keys, using a larger step with Shift', async () => {
			const handle = await renderOpenAndSettle();
			fireEvent.keyDown( handle, { key: 'ArrowRight', shiftKey: true } );
			expect( handle ).toHaveAttribute( 'aria-valuenow', '580' );
			fireEvent.keyDown( handle, { key: 'ArrowLeft' } );
			expect( handle ).toHaveAttribute( 'aria-valuenow', '596' );
			expect( window.localStorage.getItem( SITE_WIDTH_KEY ) ).toBe( '404' );
		} );

		it( 'persists the dragged width on mouse resize', async () => {
			const handle = await renderOpenAndSettle();
			fireEvent.mouseDown( handle, { button: 0, clientX: 500 } );
			fireEvent.mouseUp( document, { clientX: 560 } );
			expect( handle ).toHaveAttribute( 'aria-valuenow', '560' );
			expect( window.localStorage.getItem( SITE_WIDTH_KEY ) ).toBe( '440' );
		} );

		it( 'cleans up document drag state if the panel closes mid-resize', async () => {
			const panel = () => <aside aria-label="Panel" />;
			const { rerender } = render(
				<PanelSplitFrame siteId="one" panelOpen panel={ panel }>
					<span data-testid="content">Content</span>
				</PanelSplitFrame>
			);
			const handle = await screen.findByRole( 'separator', { name: 'Resize panel' } );

			fireEvent.mouseDown( handle, { button: 0, clientX: 500 } );
			expect( document.body ).toHaveStyle( { cursor: 'col-resize' } );
			expect( document.body ).toHaveStyle( { userSelect: 'none' } );

			rerender(
				<PanelSplitFrame siteId="one" panelOpen={ false } panel={ panel }>
					<span data-testid="content">Content</span>
				</PanelSplitFrame>
			);

			await waitFor( () => {
				expect( document.body ).toHaveStyle( { cursor: 'auto' } );
				expect( document.body ).toHaveStyle( { userSelect: 'auto' } );
			} );
			fireEvent.mouseUp( document, { clientX: 440 } );
			expect( window.localStorage.getItem( SITE_WIDTH_KEY ) ).toBeNull();
		} );

		it( 'ignores non-primary mouse buttons', async () => {
			const handle = await renderOpenAndSettle();
			fireEvent.mouseDown( handle, { button: 2, clientX: 500 } );
			fireEvent.mouseUp( document, { clientX: 200 } );
			expect( handle ).toHaveAttribute( 'aria-valuenow', '620' );
			expect( window.localStorage.getItem( SITE_WIDTH_KEY ) ).toBeNull();
		} );
	} );
} );
