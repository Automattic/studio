import { describe, expect, it } from 'vitest';
import {
	formatReplyPrompt,
	validateReplyReference,
	getMessagePreview,
	getReplyMessages,
} from '@studio/agent/protocol/reply-reference';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';
describe( 'reply references', () => {
	it( 'includes consumed steering messages in reply selection', () => {
		const entry = {
			type: 'custom',
			id: 'entry',
			customType: 'studio.user_prompt',
			data: { source: 'steer', inputId: 'correction', text: 'Use warmer colors' },
		} as SessionEntry;
		expect( getReplyMessages( [ entry ] ) ).toEqual( [
			{ entryId: 'correction', text: 'Use warmer colors', role: 'user' },
		] );
	} );
	it( 'carries a quoted passage separately from the user instruction', () => {
		const reference = {
			sessionId: 'session',
			entryId: 'message',
			excerpt: 'First line\nSecond line',
		};
		expect( validateReplyReference( reference ) ).toEqual( reference );
		expect( formatReplyPrompt( 'Make it warmer', reference ) ).toContain(
			'> First line\n> Second line\n\nMake it warmer'
		);
	} );
	it( 'preserves which answers were recommended and tells the agent they are not approval', () => {
		const reference = {
			sessionId: 'a',
			entryId: 'b',
			excerpt: 'Which palette?',
			recommendedAnswers: [ 0, 2 ],
		};
		expect( validateReplyReference( reference ) ).toEqual( reference );
		expect( formatReplyPrompt( 'Coral', reference ) ).toContain(
			'1, 3. These choices are not explicit approval.'
		);
		expect( () => validateReplyReference( { ...reference, recommendedAnswers: [ 4 ] } ) ).toThrow(
			'Invalid recommended answers'
		);
	} );
	it( 'keeps older prompts compatible and rejects malformed references at the transport boundary', () => {
		expect( validateReplyReference( undefined ) ).toBeUndefined();
		expect( formatReplyPrompt( 'Hello' ) ).toBe( 'Hello' );
		expect( () =>
			validateReplyReference( { sessionId: 'session', entryId: 'message', excerpt: 42 } )
		).toThrow( 'Invalid reply' );
		expect( () =>
			validateReplyReference( {
				sessionId: 'session',
				entryId: 'message',
				excerpt: 'a'.repeat( 4001 ),
			} )
		).toThrow( 'Invalid reply' );
	} );
} );

it( 'shows readable references without changing their source Markdown', () => {
	const source =
		'## A warmer welcome\n\nUse a **coral palette** and [book a table](https://example.com).';
	expect( getMessagePreview( source ) ).toBe(
		'A warmer welcome Use a coral palette and book a table.'
	);
	expect(
		formatReplyPrompt( 'Continue', { sessionId: 'a', entryId: 'b', excerpt: source } )
	).toContain( '**coral palette**' );
} );

it( 'keeps fenced code readable, including incomplete fences', () => {
	expect( getMessagePreview( '```js\nconst x = 1;\n``` and ```css\n:root {}\n```' ) ).toBe(
		'const x = 1; and :root {}'
	);
	expect( getMessagePreview( 'Before ```ts\nconst x = 1;' ) ).toBe( 'Before ts const x = 1;' );
} );

it( 'handles long strings of code fences without a newline', () => {
	expect( getMessagePreview( '```'.repeat( 20_000 ) ) ).toBe( '' );
} );

it( 'keeps link and image labels while preserving incomplete links', () => {
	expect( getMessagePreview( '[broken] and [site](url) ![thumbnail](image.png)' ) ).toBe(
		'[broken] and site thumbnail'
	);
	for ( const text of [ '[\\'.repeat( 20_000 ), '[]('.repeat( 20_000 ) ] ) {
		expect( getMessagePreview( text ) ).toBe( text );
	}
} );
