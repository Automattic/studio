import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useKonamiCode } from './use-konami-code';

const KONAMI = [
	'ArrowUp',
	'ArrowUp',
	'ArrowDown',
	'ArrowDown',
	'ArrowLeft',
	'ArrowRight',
	'ArrowLeft',
	'ArrowRight',
	'b',
	'a',
];

function press( key: string ) {
	act( () => {
		window.dispatchEvent( new KeyboardEvent( 'keydown', { key } ) );
	} );
}

function pressSequence( keys: string[] ) {
	keys.forEach( press );
}

describe( 'useKonamiCode', () => {
	it( 'calls onActivate once the full sequence is entered', () => {
		const onActivate = vi.fn();
		renderHook( () => useKonamiCode( onActivate ) );

		pressSequence( KONAMI );

		expect( onActivate ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'resets after a wrong key and requires the full sequence again', () => {
		const onActivate = vi.fn();
		renderHook( () => useKonamiCode( onActivate ) );

		pressSequence( KONAMI.slice( 0, 4 ) );
		press( 'x' );
		pressSequence( KONAMI.slice( 0, KONAMI.length - 1 ) );
		expect( onActivate ).not.toHaveBeenCalled();

		press( 'a' );
		expect( onActivate ).toHaveBeenCalledTimes( 1 );
	} );
} );
