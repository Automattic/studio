import { expect, it } from 'vitest';
import { displayChatMentions } from './index';

it( 'recognizes the longest composer title and leaves oversized links alone', () => {
	const title = 'x'.repeat( 100 );
	const oversized = `@[${ title }x](chat:one)`;
	expect( displayChatMentions( `${ oversized } @[${ title }](chat:two)` ) ).toBe(
		`${ oversized } @${ title }`
	);
} );

it( 'leaves repeated unfinished mentions unchanged', () => {
	const unfinished = '@['.repeat( 10000 );
	expect( displayChatMentions( unfinished ) ).toBe( unfinished );
} );
