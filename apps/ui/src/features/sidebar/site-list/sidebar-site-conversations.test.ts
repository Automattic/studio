// @vitest-environment node
import { expect, it } from 'vitest';
import { withoutListedChats, wpcomRuntimeConversationIds } from './site-conversation-list';

it( 'omits conversations matching a listed chat by WordPress.com hash, chat ID, or continuation override', async () => {
	const id = 'studio-chat';
	const runtimeId = 'u7-b1208c172e2d8f4cf2683de3771068f3';
	const override = 'u7-0123456789abcdef0123456789abcdef';
	const createdAt = '2026-12-12T13:39:34.000Z';
	const conversations = [
		runtimeId,
		id,
		override,
		'other-chat',
		'u8-b1208c172e2d8f4cf2683de3771068f3',
		undefined,
	].map( ( runtimeConversationId, index ) => ( {
		id: `thread-${ index }`,
		runtimeConversationId,
		createdAt,
		updatedAt: createdAt,
	} ) );
	const listed = withoutListedChats(
		conversations,
		[ { id }, { id: 'continued-chat', siteAgentContextId: override } ],
		await wpcomRuntimeConversationIds( 7, [ id, 'continued-chat' ] )
	);
	expect( listed.map( ( item ) => item.id ) ).toEqual( [ 'thread-3', 'thread-4', 'thread-5' ] );
} );
