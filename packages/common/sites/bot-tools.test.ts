import { expect, it } from 'vitest';
import { getLiveSiteToolPolicy, listToolsLeftBehind } from './bot-tools';

const allow = ( tools: string[], categories: string[] = [] ) => ( {
	mode: 'allow',
	tools,
	categories,
} );

it.each( [
	[ 'Everything', undefined, undefined ],
	[
		'Read-only',
		allow( [], [ 'studio-own', 'studio-read' ] ),
		{
			has: [ 'agent_memory', 'read', 'local_search' ],
			lacks: [ 'bash', 'write', 'upsert_post' ],
			categories: [ 'readonly' ],
		},
	],
	[
		'Chat only',
		allow( [], [ 'studio-own' ] ),
		{ has: [ 'agent_memory', 'wiki_read', 'schedule_message' ], lacks: [ 'read', 'bash' ] },
	],
	[
		'picked tools',
		allow( [ 'Write', 'Edit', 'Read', 'events/list' ] ),
		{ has: [ 'write', 'edit', 'events/list' ], lacks: [ 'read', 'agent_memory', 'bash' ] },
	],
	[
		'a policy written elsewhere',
		{ mode: 'deny', tools: [ 'Bash' ] },
		{ has: [], lacks: [ 'read' ] },
	],
] )( 'keeps what a bot may use on a live site: %s', ( _name, policy, expected ) => {
	const live = getLiveSiteToolPolicy( policy );
	if ( ! expected ) {
		expect( live ).toBeUndefined();
		return;
	}
	expect( live?.mode ).toBe( 'allow' );
	expect( live?.categories ).toEqual( 'categories' in expected ? expected.categories : [] );
	expect( live?.tools ).toEqual( expect.arrayContaining( expected.has ) );
	expect( live?.tools.filter( ( tool ) => expected.lacks.includes( tool ) ) ).toEqual( [] );
} );

it.each( [
	[ 'Everything', undefined, [] ],
	[ 'Chat only', allow( [], [ 'studio-own' ] ), [] ],
	[
		'Read-only',
		allow( [], [ 'studio-own', 'studio-read' ] ),
		[ 'listSites', 'checkSpeed', 'checkSeo', 'searchChats', 'findDomains' ],
	],
	[ 'half of a choice', allow( [ 'Read', 'site_push' ] ), [ 'readFiles', 'pushSites' ] ],
	[ 'a policy written elsewhere', { mode: 'deny', tools: [ 'Bash' ] }, undefined ],
] )( 'says what a bot can’t use on a live site: %s', ( _name, policy, expected ) => {
	expect( listToolsLeftBehind( policy ) ).toEqual( expected );
} );
