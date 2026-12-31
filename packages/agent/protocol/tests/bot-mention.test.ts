import { expect, it } from 'vitest';
import { linkTypedMentions } from '../bot-mention';

const members = [
	{ type: 'bot' as const, id: 'scout', name: 'Scout' },
	{ type: 'bot' as const, id: 'scout-2', name: 'Scout Two' },
	{ type: 'user' as const, id: '5', name: 'Zoë (Ops)' },
	{ type: 'bot' as const, id: 'ledger', name: 'Ledger' },
	{ type: 'bot' as const, id: 'local-ledger', name: 'Ledger' },
];

it.each( [
	[ '@scout, are you there?', '@[Scout](bot:scout), are you there?' ],
	[ 'hi @Scout two!', 'hi @[Scout Two](bot:scout-2)!' ],
	[ 'ask @zoë (ops) please', 'ask @[Zoë (Ops)](user:5) please' ],
	// Already picked from the list.
	[ '@[Scout](bot:scout) hi', '@[Scout](bot:scout) hi' ],
	// Other words, addresses and packages.
	[ '@scouting a@scout.com @acme/@scout', '@scouting a@scout.com @acme/@scout' ],
	// Two bots have this name, and only an ID says which.
	[ '@Ledger or @local-ledger', '@Ledger or @[Ledger](bot:local-ledger)' ],
] )( 'links the names typed in %s', ( text, linked ) => {
	expect( linkTypedMentions( text, members ) ).toBe( linked );
} );
