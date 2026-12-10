import { afterEach, expect, it, vi } from 'vitest';
import { createStoredMap } from '.';

afterEach( () => {
	vi.useRealTimers();
	localStorage.clear();
} );

it( 'keeps values for the next page until they are deleted', () => {
	vi.useFakeTimers();
	createStoredMap< string >( 'test:' ).set( 'chat', 'Half-written' );
	vi.runAllTimers();

	const next = createStoredMap< string >( 'test:' );
	expect( next.get( 'chat' ) ).toBe( 'Half-written' );
	next.delete( 'chat' );
	expect( createStoredMap< string >( 'test:' ).get( 'chat' ) ).toBeUndefined();
} );
