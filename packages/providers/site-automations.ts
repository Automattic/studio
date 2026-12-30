import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { RemoteSiteError, siteAbilityError } from './errors';
import type { RunAbility } from './site-members';
import type { SiteAutomation, SiteAutomationAction, SiteWorkflow } from './types';

// What bots do by themselves on a WordPress site. Each automation is a flow in the site's Data Machine
// that ends with a message to a bot. The site decides who may see and change them.

const ABILITIES = {
	pause: 'datamachine/pause-flow',
	resume: 'datamachine/resume-flow',
	delete: 'datamachine/delete-flow',
	run: 'datamachine/run-flow',
};

const REFUSED = [ 'ability_invalid_permissions', 'rest_ability_cannot_execute', 'rest_forbidden' ];
const GONE = [ 'flows_not_found', 'flow_not_found', 'flow_step_not_found' ];
const MISSING = [ 'outdated_agents_api', 'rest_ability_not_found', 'rest_no_route' ];

const automation = z
	.string()
	.regex( /^[1-9]\d*$/ )
	.transform( Number );

const changeInput = z.object( {
	automation,
	change: z.enum( [ 'pause', 'resume', 'delete', 'run' ] ),
} );

// Only what the person changed.
const editInput = z.object( {
	automation,
	step: z.string().min( 1 ),
	name: z.string().trim().min( 1 ).optional(),
	message: z.string().trim().min( 1 ).optional(),
	// A cron expression on the site's clock.
	schedule: z.string().min( 1 ).optional(),
} );

const text = z.string().nullish();

const messageSchema = z.object( {
	step_type: z.literal( 'message' ),
	flow_step_settings: z.object( { message: text, agent: text, session_id: text } ),
} );

const readsSchema = z.object( {
	settings_display: z.array( z.object( { display_value: z.unknown() } ) ),
} );

// The site's times are UTC, without saying so.
const time = z
	.string()
	.nullish()
	.transform( ( value ) => {
		const ms = value ? Date.parse( `${ value.replace( ' ', 'T' ) }Z` ) : NaN;
		return Number.isNaN( ms ) ? null : ms / 1000;
	} );

const flowSchema = z.object( {
	flow_id: z.coerce.string(),
	flow_name: z.string(),
	pipeline_id: z.coerce.string().optional(),
	// PHP sends an empty one as a list.
	flow_config: z.record( z.string(), z.unknown() ).catch( {} ),
	scheduling_config: z.object( {
		interval: text,
		cron_expression: text,
		webhook_enabled: z.boolean().nullish(),
		paused_reason: text,
	} ),
	enabled: z.boolean(),
	last_run: time,
	last_run_status: text,
	next_run: time,
	is_running: z.boolean().nullish(),
} );

const ACTIONS: readonly string[] = [
	'automations',
	'workflows',
	'changeAutomation',
	'editAutomation',
] satisfies SiteAutomationAction[];

export function isSiteAutomationAction( name: string ): name is SiteAutomationAction {
	return ACTIONS.includes( name );
}

// How each one runs, whatever it does.
function toRuns( flow: z.infer< typeof flowSchema > ) {
	const { interval, cron_expression, webhook_enabled, paused_reason } = flow.scheduling_config;
	return {
		id: flow.flow_id,
		name: flow.flow_name,
		schedule: cron_expression || ( webhook_enabled ? 'webhook' : interval || 'manual' ),
		paused: ! flow.enabled,
		ownerLeft: ! flow.enabled && paused_reason === 'owner_left' ? true : undefined,
		next: flow.next_run,
		last: flow.last_run,
		running: !! flow.is_running,
		failed: !! flow.last_run_status?.startsWith( 'failed' ),
	};
}

function toAutomation( flow: z.infer< typeof flowSchema > ): SiteAutomation | [] {
	const steps = Object.values( flow.flow_config );
	const [ step, settings ] =
		Object.entries( flow.flow_config )
			.map( ( [ id, value ] ) => [ id, messageSchema.safeParse( value ).data ] as const )
			.find( ( [ , data ] ) => data ) ?? [];
	if ( ! step || ! settings ) return [];
	const { message, agent, session_id } = settings.flow_step_settings;
	return {
		...toRuns( flow ),
		message: message ?? '',
		step,
		bot: agent || undefined,
		conversation: session_id || undefined,
		reads: steps
			.flatMap( ( step ) => readsSchema.safeParse( step ).data?.settings_display ?? [] )
			.map( ( { display_value } ) => display_value )
			.find(
				( value ): value is string => typeof value === 'string' && /^https?:\/\//.test( value )
			),
	};
}

const pipelinesSchema = z.object( {
	pipelines: z.array( z.object( { pipeline_id: z.coerce.string(), pipeline_name: z.string() } ) ),
	total: z.number(),
} );

// As many as the site gives at once.
const PIPELINES = 100;

// What the site calls the pipelines its flows belong to. Without them, flows only miss their group.
async function getPipelineNames( runAbility: RunAbility ): Promise< Map< string, string > > {
	const read = async ( offset: number ) =>
		pipelinesSchema.safeParse(
			await runAbility( 'datamachine/get-pipelines', {
				per_page: PIPELINES,
				offset,
				output_mode: 'summary',
			} )
		).data;
	const first = await read( 0 );
	const offsets = Array.from(
		{ length: Math.max( 0, Math.ceil( ( first?.total ?? 0 ) / PIPELINES ) - 1 ) },
		( _, page ) => ( page + 1 ) * PIPELINES
	);
	const pages = [ first, ...( await Promise.all( offsets.map( read ) ) ) ];
	return new Map(
		pages.flatMap(
			( page ) =>
				page?.pipelines.map(
					( { pipeline_id, pipeline_name } ) => [ pipeline_id, pipeline_name ] as const
				) ?? []
		)
	);
}

const siteError = ( code?: string ) =>
	new RemoteSiteError(
		code && GONE.includes( code )
			? __( 'This automation is no longer on the site.' )
			: code && REFUSED.includes( code )
			? __( 'Your WordPress account can’t do this on the site.' )
			: __( 'The site didn’t complete the request.' ),
		'site_automations'
	);

async function change( runAbility: RunAbility, ability: string, input: Record< string, unknown > ) {
	const output = await runAbility( ability, input );
	if ( z.object( { success: z.literal( true ) } ).safeParse( output ).success ) return;
	throw siteError( siteAbilityError( output ) );
}

// Saving a schedule replaces all of it, such as whether it's paused, so the rest goes back as it was.
async function getScheduling( id: number, runAbility: RunAbility ) {
	const output = await runAbility( 'datamachine/get-flows', { flow_id: id } );
	const found = z
		.object( {
			flows: z.tuple( [ z.object( { scheduling_config: z.record( z.string(), z.unknown() ) } ) ] ),
		} )
		.safeParse( output );
	if ( ! found.success ) throw siteError( siteAbilityError( output ) );
	return found.data.flows[ 0 ].scheduling_config;
}

export async function runSiteAutomationAction(
	action: SiteAutomationAction,
	input: Record< string, string >,
	runAbility: RunAbility
): Promise< SiteAutomation[] | SiteWorkflow[] | { success: true } > {
	if ( action === 'changeAutomation' ) {
		const parsed = changeInput.parse( input );
		await change( runAbility, ABILITIES[ parsed.change ], { flow_id: parsed.automation } );
		return { success: true };
	}
	if ( action === 'editAutomation' ) {
		const { automation: id, step, name, message, schedule } = editInput.parse( input );
		if ( message ) {
			await change( runAbility, 'datamachine/update-flow-step', {
				flow_step_id: step,
				flow_step_settings: { message },
			} );
		}
		if ( name || schedule ) {
			await change( runAbility, 'datamachine/update-flow', {
				flow_id: id,
				...( name && { flow_name: name } ),
				...( schedule && {
					scheduling_config: {
						...( await getScheduling( id, runAbility ) ),
						interval: 'cron',
						cron_expression: schedule,
					},
				} ),
			} );
		}
		return { success: true };
	}
	const listsWorkflows = action === 'workflows';
	const [ output, names ] = await Promise.all( [
		runAbility( 'datamachine/get-flows', {
			// Older versions ignore the step type and return every flow.
			...( listsWorkflows ? { output_mode: 'list' } : { step_type: 'message' } ),
			per_page: 0,
		} ),
		listsWorkflows ? getPipelineNames( runAbility ) : undefined,
	] );
	// The site doesn't have Data Machine, or doesn't show its automations to this person.
	const code = siteAbilityError( output );
	if ( code && [ ...REFUSED, ...MISSING ].includes( code ) ) return [];
	const listed = z.object( { flows: z.array( flowSchema ) } ).safeParse( output );
	if ( ! listed.success ) {
		throw new RemoteSiteError( __( 'The site didn’t complete the request.' ), 'site_automations' );
	}
	if ( ! listsWorkflows ) return listed.data.flows.flatMap( toAutomation );
	// Every flow, as this listing doesn't say what each does.
	return listed.data.flows.map( ( flow ) => {
		const group = names?.get( flow.pipeline_id ?? '' );
		return { ...toRuns( flow ), group: group === flow.flow_name ? undefined : group };
	} );
}
