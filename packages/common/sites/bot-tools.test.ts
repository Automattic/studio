import { expect, it } from 'vitest';
import { getLiveSiteToolPolicy, getPassedOnPolicy, listPolicyTools } from './bot-tools';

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
		{ has: [ 'agent_memory', 'wiki_read', 'create_automation' ], lacks: [ 'read', 'bash' ] },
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
	[ 'Read-only', allow( [], [ 'studio-own', 'studio-read' ] ), false ],
	[ 'files only', allow( [ 'Read', 'Write', 'Edit' ] ), false ],
	[ 'commands', allow( [ 'Bash' ] ), true ],
] )( 'passes on WordPress Studio’s tools with: %s', ( _name, policy, passes ) => {
	expect( listPolicyTools( getPassedOnPolicy( policy ) )?.includes( 'site_push' ) ).toBe( passes );
} );
