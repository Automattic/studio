// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { runSiteAutomationAction } from '../site-automations';

// As Data Machine returns one.
const flow = ( id: number, values: object = {} ) => ( {
	flow_id: id,
	flow_name: `Flow ${ id }`,
	group: `Flow ${ id }`,
	owned: false,
	schedule: 'daily',
	enabled: true,
	paused_reason: null,
	last_run: null,
	last_run_status: null,
	is_running: false,
	next_run: null,
	...values,
} );

it( 'lists what each site of a network does by itself', async () => {
	const runAbility = vi.fn( async () => ( {
		sites: [
			{
				site: 'example.com',
				name: 'Main',
				automations: [
					flow( 1, {
						schedule: '0 9 * * 1',
						enabled: false,
						paused_reason: 'owner_left',
						last_run: '2026-12-28 14:00:04',
						last_run_status: 'failed - no answer',
						work: { step_id: 's1', type: 'message', agent: 'ledger', session_id: 'c1' },
					} ),
				],
			},
			{
				site: 'wire.example.com',
				name: 'Wire',
				automations: [
					flow( 1, {
						group: 'Festivals',
						owned: true,
						source: { type: 'rss', name: 'RSS Feed', url: 'https://example.com/feed' },
						work: { step_id: 's2', type: 'ai' },
						destination: {
							type: 'wordpress_publish',
							name: 'WordPress',
							post_type: 'News Wire',
							post_status: 'draft',
						},
					} ),
				],
			},
			{ site: 'down.example.com', name: 'Down', automations: [], error: 'No answer.' },
		],
	} ) );
	const plain = { paused: false, next: null, last: null, running: false, failed: false };
	expect( await runSiteAutomationAction( 'automations', {}, runAbility ) ).toEqual( [
		{
			site: 'example.com',
			name: 'Main',
			automations: [
				{
					...plain,
					id: '1',
					name: 'Flow 1',
					asks: { step: 's1', of: 'message' },
					bot: 'ledger',
					conversation: 'c1',
					owned: false,
					schedule: '0 9 * * 1',
					paused: true,
					ownerLeft: true,
					last: Date.UTC( 2026, 11, 28, 14, 0, 4 ) / 1000,
					failed: true,
				},
			],
		},
		{
			site: 'wire.example.com',
			name: 'Wire',
			automations: [
				{
					...plain,
					id: '1',
					name: 'Flow 1',
					group: 'Festivals',
					asks: { step: 's2', of: 'ai' },
					source: 'RSS Feed',
					reads: 'https://example.com/feed',
					destination: { name: 'WordPress', postType: 'News Wire', status: 'draft' },
					owned: true,
					schedule: 'daily',
				},
			],
		},
		{ site: 'down.example.com', name: 'Down', automations: [], failed: true },
	] );
} );

it( 'lists none where there are none to see, and fails where it can’t tell', async () => {
	const list = ( listed: unknown, flows?: unknown ) =>
		runSiteAutomationAction( 'automations', {}, async ( name ) =>
			name === 'datamachine/list-automations' ? listed : flows
		);
	const missing = { error: 'rest_ability_not_found' };
	expect( await list( { error: 'rest_ability_cannot_execute' } ) ).toEqual( [] );
	expect( await list( missing, missing ) ).toEqual( [] );
	await expect( list( missing, { flows: [ 1 ] } ) ).rejects.toThrow( 'Update Data Machine' );
	await expect( list( undefined ) ).rejects.toThrow( 'The site didn’t complete the request.' );
} );

it( 'changes one on the site it’s on', async () => {
	const runAbility = vi.fn( async ( _name: string, input: object ) => {
		const { ability, input: values } = input as { ability: string; input: { flow_id: number } };
		if ( values.flow_id === 9 ) return { error: 'flows_not_found' };
		return ability === 'datamachine/get-flows'
			? {
					flows: [
						{
							scheduling_config: { interval: 'daily', enabled: false },
							flow_config: {
								one: { prompt_queue: [ { prompt: 'Write.' } ] },
								two: { prompt_queue: [ { prompt: 'A' }, { prompt: 'B' } ] },
								say: { flow_step_settings: { message: 'Go' } },
							},
						},
					],
			  }
			: { success: true };
	} );
	const on = 'wire.example.com';
	const ran = () => runAbility.mock.calls.splice( 0 ).map( ( [ , input ] ) => input );
	const act = (
		...[ action, input ]: [ Parameters< typeof runSiteAutomationAction >[ 0 ], object ]
	) => runSiteAutomationAction( action, { automation: '7', on, ...input }, runAbility );

	await act( 'changeAutomation', { change: 'pause' } );
	expect( runAbility.mock.calls[ 0 ][ 0 ] ).toBe( 'datamachine/run-on-site' );
	expect( ran() ).toEqual( [
		{ site: on, ability: 'datamachine/pause-flow', input: { flow_id: 7 } },
	] );
	await expect( act( 'changeAutomation', { automation: '9', change: 'run' } ) ).rejects.toThrow(
		'This automation is no longer on the site.'
	);

	expect( await act( 'automationMessage', { step: 'one', of: 'ai' } ) ).toEqual( {
		message: 'Write.',
	} );
	expect( await act( 'automationMessage', { step: 'two', of: 'ai' } ) ).toEqual( {
		message: null,
	} );
	expect( await act( 'automationMessage', { step: 'say', of: 'message' } ) ).toEqual( {
		message: 'Go',
	} );
	ran();

	await act( 'editAutomation', {
		step: 'one',
		of: 'ai',
		message: 'Shorter.',
		schedule: '0 9 * * *',
	} );
	await act( 'editAutomation', { step: 'say', of: 'message', message: 'Stop' } );
	expect( ran() ).toEqual( [
		{
			site: on,
			ability: 'datamachine/update-flow-step',
			input: { flow_step_id: 'one', user_message: 'Shorter.' },
		},
		{ site: on, ability: 'datamachine/get-flows', input: { flow_id: 7 } },
		{
			site: on,
			ability: 'datamachine/update-flow',
			input: {
				flow_id: 7,
				scheduling_config: { interval: 'cron', enabled: false, cron_expression: '0 9 * * *' },
			},
		},
		{
			site: on,
			ability: 'datamachine/update-flow-step',
			input: { flow_step_id: 'say', flow_step_settings: { message: 'Stop' } },
		},
	] );
} );
