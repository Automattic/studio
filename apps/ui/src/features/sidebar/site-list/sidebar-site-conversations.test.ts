// @vitest-environment node
import { expect, it } from 'vitest';
import { withoutListedChats } from './site-conversation-list';

it( 'omits conversations whose context ID matches a chat ID or continuation ID', () => {
	const timestamp = '2026-12-12T13:39:34.000Z';
	const conversations = [ 'studio-chat', 'continued-context', 'other-chat' ].map( ( id ) => ( {
		id,
		createdAt: timestamp,
		updatedAt: timestamp,
	} ) );
	const listed = withoutListedChats( conversations, [
		{ id: 'studio-chat' },
		{ id: 'continued-chat', siteAgentContextId: 'continued-context' },
	] );
	expect( listed.map( ( item ) => item.id ) ).toEqual( [ 'other-chat' ] );
} );
