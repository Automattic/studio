import { expect, it, vi } from 'vitest';
import { createFakeHost } from './fake-host';
import { createSearchChatsTool } from '../tools/search-chats';
import { resolveConversationTools } from '../tools';
import { listHydratedAiSessions } from '../sessions/manage';
import { readSearchEntries } from '../sessions/message-search';
import type { AiSessionSummary } from '@studio/agent/protocol/sessions/types';

vi.mock( '../sessions/manage', () => ( { listHydratedAiSessions: vi.fn() } ) );
vi.mock( '../sessions/message-search', () => ( { readSearchEntries: vi.fn() } ) );
const chatScope = { siteId: 'local', sessionId: 'current' };
const host = createFakeHost();
const context = { host, onProgress: vi.fn() };
const tool = createSearchChatsTool( chatScope );
it( 'requires both a UI and a site scope', () => {
	const options = { tracks: {} as never, chatScope };
	const search = expect.objectContaining( { name: 'search_chats' } );
	expect( resolveConversationTools( { ...host, ui: undefined }, options ) ).not.toContainEqual(
		search
	);
	const uiHost = { ...host, ui: {} as never };
	expect( resolveConversationTools( uiHost, { ...options, unattended: true } ) ).not.toContainEqual(
		search
	);
	expect(
		resolveConversationTools( uiHost, { ...options, chatScope: undefined } )
	).not.toContainEqual( search );
	expect( resolveConversationTools( uiHost, options ) ).toContainEqual( search );
} );
it( 'searches titles and messages and checks ownership again on direct reads', async () => {
	vi.mocked( listHydratedAiSessions ).mockResolvedValue(
		[ 'current', 'other', 'old', 'allowed' ].map(
			( id ) =>
				( {
					id,
					ownerSiteId: id === 'other' ? 'remote' : 'local',
					archived: id === 'old',
					title: 'Homepage',
					filePath: id,
				} ) as AiSessionSummary
		)
	);
	vi.mocked( readSearchEntries ).mockResolvedValue( [
		{
			type: 'custom',
			customType: 'studio.user_prompt',
			data: { source: 'prompt', text: 'Use orchid' },
		} as never,
	] );
	for ( const query of [ 'homepage', 'orchid' ] ) {
		expect( ( await tool.handler( { query }, context ) ).structuredContent ).toEqual( {
			matches: [ expect.objectContaining( { chatId: 'allowed' } ) ],
		} );
	}
	for ( const chatId of [ 'current', 'other', 'old', 'unknown' ] ) {
		await expect( tool.handler( { chatId }, context ) ).rejects.toThrow( 'unavailable' );
	}
	expect(
		( await tool.handler( { chatId: 'allowed' }, context ) ).structuredContent
	).toMatchObject( { messages: [ { role: 'user', text: 'Use orchid' } ] } );
	expect(
		vi.mocked( readSearchEntries ).mock.calls.every( ( [ path ] ) => path === 'allowed' )
	).toBe( true );
} );

it( 'continues inside a long message without dropping the decision or repeating adjacent messages', async () => {
	vi.mocked( listHydratedAiSessions ).mockResolvedValue( [
		{ id: 'allowed', ownerSiteId: 'local', filePath: 'allowed' } as AiSessionSummary,
	] );
	const long = 'A'.repeat( 2200 ) + 'Choose orchid.' + 'B'.repeat( 2400 );
	vi.mocked( readSearchEntries ).mockResolvedValue(
		[ 'First', long, 'Last' ].map(
			( text, index ) =>
				( {
					id: String( index ),
					parentId: index ? String( index - 1 ) : null,
					timestamp: '2026-12-15T12:00:00Z',
					type: 'custom',
					customType: 'studio.user_prompt',
					data: { source: 'prompt', text },
				} ) as const
		)
	);
	let cursor: { before?: number; offset?: number } = {};
	const pages: string[] = [];
	for ( let i = 0; i < 3; i++ ) {
		const result = await tool.handler( { chatId: 'allowed', ...cursor }, context );
		const { messages, before, offset } = result.structuredContent as {
			messages: { text: string }[];
			before?: number;
			offset?: number;
		};
		pages.unshift( ...messages.map( ( m ) => m.text ) );
		cursor = { before, offset };
	}
	expect( pages.join( '' ) ).toBe( 'First' + long + 'Last' );
	expect( cursor.before ).toBeUndefined();
} );
