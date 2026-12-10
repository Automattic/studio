import { afterEach, expect, it, vi } from 'vitest';

afterEach( () => {
	vi.useRealTimers();
	localStorage.clear();
} );

it( 'keeps a draft for the next window until it is emptied', async () => {
	vi.useFakeTimers();
	const first = await import( './draft-store' );
	first.saveComposerDraft( 'chat', { text: 'Half-written', attachments: [] } );
	vi.runAllTimers();

	vi.resetModules();
	const next = await import( './draft-store' );
	expect( next.getComposerDraft( 'chat' ).text ).toBe( 'Half-written' );
	next.saveComposerDraft( 'chat', { text: '', attachments: [] } );
	expect( localStorage.length ).toBe( 0 );
} );
