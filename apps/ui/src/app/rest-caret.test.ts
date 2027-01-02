import { afterEach, expect, it, vi } from 'vitest';
import { restCaretWhenIdle } from './rest-caret';

afterEach( () => vi.useRealTimers() );

it( 'rests the text cursor after 30 idle seconds and wakes it with the next key', () => {
	vi.useFakeTimers();
	const { dataset } = document.documentElement;
	const stop = restCaretWhenIdle();

	vi.advanceTimersByTime( 29_000 );
	document.body.dispatchEvent( new KeyboardEvent( 'keydown', { bubbles: true } ) );
	vi.advanceTimersByTime( 29_000 );
	expect( dataset ).not.toHaveProperty( 'caretResting' );
	vi.advanceTimersByTime( 1_000 );
	expect( dataset ).toHaveProperty( 'caretResting' );

	document.body.dispatchEvent( new KeyboardEvent( 'keydown', { bubbles: true } ) );
	expect( dataset ).not.toHaveProperty( 'caretResting' );
	stop();
} );
