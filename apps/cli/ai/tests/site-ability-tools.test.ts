import { applyToolPolicy } from '@studio/agent/core/tool-policy';
import { createSiteBotTools } from '@studio/agent/node/tools/site-bot-tools';
import { expect, it } from 'vitest';
import { createAbilityTools, listPolicyAbilities } from 'cli/ai/site-ability-tools';

const ability = ( name: string, input: unknown = [] ) => ( {
	name,
	label: name,
	description: name,
	category: 'Events',
	readonly: false,
	input,
} );

it( 'gives a bot the abilities its policy names, and runs each with its own input', async () => {
	const long = `events/${ 'a-very-long-ability-name-'.repeat( 3 ) }`;
	const abilities = [
		ability( 'events/list', {
			type: 'object',
			properties: {
				city: { type: 'string', required: true },
				filter: { type: 'object', properties: [] },
			},
		} ),
		ability( 'events/delete' ),
		ability( 'events/get', { type: 'integer' } ),
		ability( long ),
	];
	const toolPolicy = {
		mode: 'allow',
		tools: [ 'Read', 'events/list', 'events/get', long, 'gone/ability' ],
		categories: [],
	};
	const { tools, resolve } = createAbilityTools( abilities, listPolicyAbilities( toolPolicy ) );
	const siteTools = createSiteBotTools( {
		siteTools: tools,
		runSiteTool: async ( name, parameters ) => resolve( name, parameters ),
	} as Parameters< typeof createSiteBotTools >[ 0 ] );
	const kept = applyToolPolicy( siteTools, toolPolicy );

	expect( kept.map( ( { name } ) => name ).slice( 0, 2 ) ).toEqual( [
		'wpab__events__list',
		'wpab__events__get',
	] );
	expect( kept ).toHaveLength( 3 );
	expect( kept[ 2 ].name ).toMatch( /^[a-zA-Z0-9_-]{64}$/ );
	// Providers refuse the request for a schema that isn't strict.
	expect( tools[ 0 ].parameters ).toEqual( {
		type: 'object',
		properties: { city: { type: 'string' }, filter: { type: 'object', properties: {} } },
		required: [ 'city' ],
	} );
	expect( resolve( 'wpab__events__get', { input: 7 } ) ).toEqual( {
		ability: 'events/get',
		input: 7,
	} );
	expect( () => resolve( 'wpab__events__delete', {} ) ).toThrow( 'has no tool' );
	expect( applyToolPolicy( siteTools, { ...toolPolicy, tools: [ 'Read' ] } ) ).toEqual( [] );
	expect( listPolicyAbilities( undefined ) ).toEqual( [] );
} );
