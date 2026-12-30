// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { runSiteAutomationAction } from '../site-automations';

// As Data Machine returns one.
const flow = ( id: number, steps: object[], values: object = {} ) => ( {
	flow_id: id,
	flow_name: `Flow ${ id }`,
	flow_config: Object.fromEntries( steps.map( ( step, index ) => [ `step_${ index }`, step ] ) ),
	scheduling_config: { interval: 'daily' },
	enabled: true,
	last_run: null,
	last_run_status: null,
	next_run: null,
	...values,
} );
const message = ( settings: object ) => ( {
	step_type: 'message',
	flow_step_settings: { message: 'Go', ...settings },
} );

it( 'lists what messages a bot', async () => {
	const runAbility = vi.fn( async () => ( {
		flows: [
			flow(
				1,
				[
					{
						step_type: 'fetch',
						settings_display: [
							{ label: 'Items', display_value: 20 },
							{ label: 'Feed URL', display_value: 'https://example.com/feed' },
						],
					},
					message( { agent: 'ledger', session_id: 'c1' } ),
				],
				{
					scheduling_config: {
						interval: 'cron',
						cron_expression: '0 9 * * 1',
						paused_reason: 'owner_left',
					},
					enabled: false,
					last_run: '2026-12-28 14:00:04',
					last_run_status: 'failed - no answer',
				}
			),
			flow( 2, [ message( { agent: '', session_id: '', connector: 'roadie' } ) ], {
				scheduling_config: { interval: 'manual', webhook_enabled: true },
				next_run: '2027-01-01 00:48:45',
				is_running: true,
			} ),
			flow( 3, [ { step_type: 'ai' } ] ),
			{ ...flow( 4, [] ), flow_config: [] },
		],
	} ) );
	expect( await runSiteAutomationAction( 'automations', {}, runAbility ) ).toEqual( [
		{
			id: '1',
			name: 'Flow 1',
			message: 'Go',
			step: 'step_1',
			bot: 'ledger',
			conversation: 'c1',
			schedule: '0 9 * * 1',
			reads: 'https://example.com/feed',
			paused: true,
			ownerLeft: true,
			next: null,
			last: Date.UTC( 2026, 11, 28, 14, 0, 4 ) / 1000,
			running: false,
			failed: true,
		},
		{
			id: '2',
			name: 'Flow 2',
			message: 'Go',
			step: 'step_0',
			schedule: 'webhook',
			paused: false,
			next: Date.UTC( 2027, 0, 1, 0, 48, 45 ) / 1000,
			last: null,
			running: true,
			failed: false,
		},
	] );
} );

it( 'lists everything a site does on a schedule, under the name of its pipeline', async () => {
	const runAbility = vi.fn( async ( name: string, input: { offset?: number } ) =>
		name === 'datamachine/get-flows'
			? {
					flows: [
						{
							...flow( 7, [], { last_run_status: 'failed' } ),
							flow_config: [],
							pipeline_id: '101',
						},
						{ ...flow( 8, [] ), pipeline_id: 1 },
					],
			  }
			: {
					total: 101,
					pipelines: input.offset
						? [ { pipeline_id: 101, pipeline_name: 'Austin Events' } ]
						: [ { pipeline_id: 1, pipeline_name: 'Flow 8' } ],
			  }
	);
	expect( await runSiteAutomationAction( 'workflows', {}, runAbility ) ).toEqual( [
		expect.objectContaining( { id: '7', group: 'Austin Events', failed: true, schedule: 'daily' } ),
		expect.objectContaining( { id: '8', group: undefined, failed: false } ),
	] );
	expect( runAbility ).toHaveBeenCalledWith( 'datamachine/get-flows', {
		output_mode: 'list',
		per_page: 0,
	} );
} );

it( 'lists none where the site refuses, and fails where it doesn’t answer', async () => {
	const list = ( output: unknown ) =>
		runSiteAutomationAction( 'automations', {}, async () => output );
	expect( await list( { error: 'ability_invalid_permissions' } ) ).toEqual( [] );
	expect( await list( { error: 'rest_ability_not_found' } ) ).toEqual( [] );
	await expect( list( { error: 'wordpress_user' } ) ).rejects.toThrow( 'didn’t complete' );
	await expect( list( null ) ).rejects.toThrow( 'didn’t complete' );
} );

it( 'changes one, and says why the site didn’t', async () => {
	const runAbility = vi
		.fn()
		.mockResolvedValueOnce( { success: true } )
		.mockResolvedValueOnce( { error: 'flows_not_found' } );
	const input = { automation: '7', change: 'pause' };
	await runSiteAutomationAction( 'changeAutomation', input, runAbility );
	expect( runAbility ).toHaveBeenCalledWith( 'datamachine/pause-flow', { flow_id: 7 } );
	await expect( runSiteAutomationAction( 'changeAutomation', input, runAbility ) ).rejects.toThrow(
		'no longer on the site'
	);
} );

it( 'edits only what changed', async () => {
	const runAbility = vi.fn().mockResolvedValue( { success: true } );
	const edit = ( values: Record< string, string > ) =>
		runSiteAutomationAction(
			'editAutomation',
			{ automation: '7', step: 'step_0', ...values },
			runAbility
		);
	await edit( { message: 'Say "hi"\n\\o/' } );
	await edit( { name: 'Greeting' } );
	expect( runAbility.mock.calls ).toEqual( [
		[
			'datamachine/update-flow-step',
			{ flow_step_id: 'step_0', flow_step_settings: { message: 'Say "hi"\n\\o/' } },
		],
		[ 'datamachine/update-flow', { flow_id: 7, flow_name: 'Greeting' } ],
	] );
	runAbility.mockClear();
	runAbility.mockResolvedValueOnce( {
		flows: [ { scheduling_config: { interval: 'daily', enabled: false, timezone: 'Asia/Tokyo' } } ],
	} );
	await edit( { schedule: '0 9 * * 1' } );
	expect( runAbility ).toHaveBeenLastCalledWith( 'datamachine/update-flow', {
		flow_id: 7,
		scheduling_config: {
			interval: 'cron',
			cron_expression: '0 9 * * 1',
			enabled: false,
			timezone: 'Asia/Tokyo',
		},
	} );
	runAbility.mockResolvedValue( { error: 'flow_step_not_found' } );
	await expect( edit( { message: 'Hi' } ) ).rejects.toThrow( 'no longer on the site' );
} );
