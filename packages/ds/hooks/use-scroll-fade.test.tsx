import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useScrollFade } from './use-scroll-fade';

function ScrollArea() {
	const ref = useScrollFade< HTMLDivElement >();
	return (
		<div ref={ ref } role="region" aria-label="Content">
			<p>Content</p>
		</div>
	);
}

function setScroll( node: HTMLElement, top: number, height = 1000 ) {
	Object.defineProperties( node, {
		scrollHeight: { configurable: true, value: height },
		clientHeight: { configurable: true, value: 400 },
		scrollTop: { configurable: true, value: top },
	} );
	fireEvent.scroll( node );
}

const bottomFade = ( node: HTMLElement ) => node.style.getPropertyValue( '--scroll-fade-bottom' );

describe( 'scroll fades', () => {
	it( 'leaves short content clear and fades only overflowing edges', async () => {
		render( <ScrollArea /> );
		const node = screen.getByRole( 'region', { name: 'Content' } );
		setScroll( node, 0, 300 );
		await waitFor( () => expect( bottomFade( node ) ).toBe( '0px' ) );
		expect( node ).not.toHaveAttribute( 'data-scroll-top' );
		expect( node ).not.toHaveAttribute( 'data-scroll-bottom' );
		setScroll( node, 0 );
		await waitFor( () => expect( node ).toHaveAttribute( 'data-scroll-bottom' ) );
		expect( node ).not.toHaveAttribute( 'data-scroll-top' );
		setScroll( node, 300 );
		await waitFor( () => expect( node ).toHaveAttribute( 'data-scroll-top' ) );
		expect( bottomFade( node ) ).toBe( '24px' );
		setScroll( node, 600 );
		await waitFor( () => expect( bottomFade( node ) ).toBe( '0px' ) );
		expect( node ).not.toHaveAttribute( 'data-scroll-bottom' );
	} );
} );
