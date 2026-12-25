import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MarqueeLabel } from './index';

let width = 100;
let textWidth = 160;
let resize: () => void;
let reduced = false;
let hover = true;
let motionChange: () => void;
const cancel = vi.fn();
const animate = vi.fn();

beforeEach( () => {
	vi.useFakeTimers();
	width = 100;
	textWidth = 160;
	reduced = false;
	hover = true;
	cancel.mockReset();
	animate.mockReset().mockReturnValue( { cancel, onfinish: null } );
	vi.stubGlobal(
		'ResizeObserver',
		class {
			constructor( callback: () => void ) {
				resize = callback;
			}
			observe() {}
			disconnect() {}
		}
	);
	vi.spyOn( window, 'matchMedia' ).mockImplementation( ( query ) => ( {
		get matches() {
			return query.includes( 'reduced-motion' ) ? reduced : hover;
		},
		media: query,
		onchange: null,
		addListener: vi.fn(),
		removeListener: vi.fn(),
		addEventListener: ( _event: string, callback: EventListenerOrEventListenerObject ) => {
			if ( query.includes( 'reduced-motion' ) ) {
				motionChange = callback as () => void;
			}
		},
		removeEventListener: vi.fn(),
		dispatchEvent: vi.fn(),
	} ) );
	vi.spyOn( HTMLElement.prototype, 'clientWidth', 'get' ).mockImplementation( () => width );
	vi.spyOn( HTMLElement.prototype, 'scrollWidth', 'get' ).mockImplementation( () => textWidth );
	Object.defineProperty( HTMLElement.prototype, 'animate', { configurable: true, value: animate } );
} );

afterEach( () => {
	cleanup();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	delete ( HTMLElement.prototype as Partial< HTMLElement > ).animate;
	vi.useRealTimers();
} );

function setup( attributes: Record< string, string | undefined > = {} ) {
	const view = render(
		<button data-slot="tabs-trigger" { ...attributes }>
			<MarqueeLabel>A long label</MarqueeLabel>
			<span>Fixed badge</span>
		</button>
	);
	return { ...view, row: view.getByRole( 'button' ) };
}

it( 'keeps fitting and reduced-motion labels static', async () => {
	const { row } = setup();
	fireEvent.mouseEnter( row );
	width = 160;
	await act( () => {
		resize();
		vi.advanceTimersByTime( 600 );
	} );
	expect( animate ).not.toHaveBeenCalled();
	width = 100;
	reduced = true;
	await act( () => {
		motionChange();
		vi.advanceTimersByTime( 600 );
	} );
	expect( animate ).not.toHaveBeenCalled();
	reduced = false;
	await act( () => {
		motionChange();
		vi.advanceTimersByTime( 600 );
	} );
	expect( animate ).toHaveBeenCalledTimes( 1 );
	reduced = true;
	await act( () => motionChange() );
	expect( cancel ).toHaveBeenCalledOnce();
	expect( row ).toHaveAccessibleName( 'A long label Fixed badge' );
} );

it( 'ignores coarse-pointer hover', async () => {
	hover = false;
	const { row } = setup();
	fireEvent.mouseEnter( row );
	await act( () => vi.advanceTimersByTime( 600 ) );
	expect( animate ).not.toHaveBeenCalled();
} );

it( 'scrolls a selected command until the highlight moves away', async () => {
	const { getByRole } = render(
		<div role="option" aria-selected="false" data-marquee-row>
			<MarqueeLabel>A long description</MarqueeLabel>
		</div>
	);
	const row = getByRole( 'option' );
	await act( () => row.setAttribute( 'aria-selected', 'true' ) );
	await act( () => vi.advanceTimersByTime( 600 ) );
	expect( animate ).toHaveBeenCalledOnce();
	await act( () => row.setAttribute( 'aria-selected', 'false' ) );
	expect( cancel ).toHaveBeenCalledOnce();
} );
