import { expect, it } from 'vitest';
import { withoutListedChats } from './site-conversation-list';
import type { SiteConversationSummary } from '@/data/core';

it( 'omits a site conversation whose runtime ID matches a listed chat', () => {
	const createdAt = '2026-12-12T13:39:34.000Z';
	const conversations: SiteConversationSummary[] = [
		{ id: 'site-thread', runtimeConversationId: 'studio-chat', createdAt, updatedAt: createdAt },
		{ id: 'external-thread', runtimeConversationId: 'other-chat', createdAt, updatedAt: createdAt },
		{ id: 'studio-chat', createdAt, updatedAt: createdAt },
	];
	const listed = withoutListedChats( conversations, [ { id: 'studio-chat' } ] );
	expect( listed.map( ( item ) => item.id ) ).toEqual( [ 'external-thread', 'studio-chat' ] );
} );
