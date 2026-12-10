import { afterEach, expect, it, vi } from 'vitest';
import { createStoredMap } from '.';

afterEach( () => {
	vi.useRealTimers();
	localStorage.clear();
} );

it( 'keeps values for the next page until they are deleted', () => {
	vi.useFakeTimers();
	createStoredMap< string >( 'test:', { delayMs: 500 } ).set( 'chat', 'Half-written' );
	expect( localStorage.getItem( 'test:chat' ) ).toBeNull();
	vi.runAllTimers();

	const next = createStoredMap< string >( 'test:' );
	expect( next.get( 'chat' ) ).toBe( 'Half-written' );
	next.delete( 'chat' );
	expect( next.get( 'chat' ) ).toBeUndefined();
} );

it( 'reads values an older build stored as plain text', () => {
	localStorage.setItem( 'test:provider', 'wpcom' );
	localStorage.setItem( 'test:width', '320' );
	const stored = createStoredMap< unknown >( 'test:' );
	expect( stored.get( 'provider' ) ).toBe( 'wpcom' );
	expect( stored.get( 'width' ) ).toBe( 320 );
} );
