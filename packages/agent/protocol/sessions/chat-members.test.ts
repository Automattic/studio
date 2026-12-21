import { expect, it } from 'vitest';
import {
	CHAT_PERSON,
	decideResponders,
	STUDIO_AGENT,
	type ChatAgent,
	type ChatMention,
} from './chat-members';

const editor = {
	...STUDIO_AGENT,
	id: 'agent:editor',
	policy: { respond: 'mention' },
} as const satisfies ChatAgent;
const quiet = {
	...editor,
	id: 'agent:quiet',
	policy: { respond: 'never' },
} as const satisfies ChatAgent;
const members = [ CHAT_PERSON, STUDIO_AGENT, editor, quiet ];
const agent = ( id: string ): ChatMention => ( { type: 'agent', id } );

it.each( [
	[ 'plain', CHAT_PERSON, [], 0, [ STUDIO_AGENT.id ] ],
	[ 'explicit', CHAT_PERSON, [ agent( editor.id ) ], 0, [ editor.id ] ],
	[
		'both in roster order',
		CHAT_PERSON,
		[ agent( editor.id ), agent( STUDIO_AGENT.id ) ],
		0,
		[ STUDIO_AGENT.id, editor.id ],
	],
	[ 'person mention', CHAT_PERSON, [ { type: 'person', id: 'person:other' } ], 0, [] ],
	[ 'unresolved mention', CHAT_PERSON, [ agent( 'agent:unknown' ) ], 0, [] ],
	[ 'never', CHAT_PERSON, [ agent( quiet.id ) ], 0, [] ],
	[ 'agent without mentions', editor, [], 0, [] ],
	[
		'agent mentioning peers',
		editor,
		[ agent( editor.id ), agent( STUDIO_AGENT.id ) ],
		2,
		[ STUDIO_AGENT.id ],
	],
	[ 'depth cap', editor, [ agent( STUDIO_AGENT.id ) ], 3, [] ],
] as const )( '%s', ( _name, author, mentions, depth, expected ) => {
	expect(
		decideResponders( { members, author, mentions, depth } ).map( ( member ) => member.id )
	).toEqual( expected );
} );
