import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { RemoteSiteError, siteAbilityError } from './errors';
import type { RunAbility } from './site-members';
import type { SiteAutomationAction, SiteAutomations } from './types';

// What a WordPress site does by itself: the flows of its Data Machine. The site decides who may see and
// change them. One site of a network answers for the others too, and passes changes on to them.

const ABILITIES = {
	pause: 'datamachine/pause-flow',
	resume: 'datamachine/resume-flow',
	delete: 'datamachine/delete-flow',
	run: 'datamachine/run-flow',
};

const REFUSED = [ 'ability_invalid_permissions', 'rest_ability_cannot_execute', 'rest_forbidden' ];
const GONE = [ 'flows_not_found', 'flow_not_found', 'flow_step_not_found', 'site_not_found' ];
const MISSING = [ 'outdated_agents_api', 'rest_ability_not_found', 'rest_no_route' ];

const automation = z
	.string()
	.regex( /^[1-9]\d*$/ )
	.transform( Number );

// The site it's on, as the listing gave it.
const target = { automation, on: z.string().min( 1 ) };

const changeInput = z.object( {
	...target,
	change: z.enum( [ 'pause', 'resume', 'delete', 'run' ] ),
} );

const asks = { step: z.string().min( 1 ), of: z.enum( [ 'message', 'ai' ] ) };

const messageInput = z.object( { ...target, ...asks } );

// Only what the person changed.
const editInput = z.object( {
	...target,
	step: asks.step.optional(),
	of: asks.of.optional(),
	name: z.string().trim().min( 1 ).optional(),
	message: z.string().trim().min( 1 ).optional(),
	// A cron expression on the site's clock.
	schedule: z.string().min( 1 ).optional(),
} );

const text = z
	.string()
	.nullish()
	.transform( ( value ) => value || undefined );

// The site's times are UTC, without saying so.
const time = z
	.string()
	.nullish()
	.transform( ( value ) => {
		const ms = value ? Date.parse( `${ value.replace( ' ', 'T' ) }Z` ) : NaN;
		return Number.isNaN( ms ) ? null : ms / 1000;
	} );

const flowSchema = z
	.object( {
		flow_id: z.coerce.string(),
		flow_name: z.string(),
		group: text,
		owned: z.boolean(),
		schedule: z.string(),
		enabled: z.boolean(),
		paused_reason: text,
		last_run: time,
		last_run_status: text,
		next_run: time,
		is_running: z.boolean(),
		source: z.object( { name: z.string(), url: text } ).optional(),
		work: z
			.object( {
				step_id: z.string(),
				type: z.enum( [ 'message', 'ai' ] ),
				agent: text,
				session_id: text,
			} )
			.optional(),
		destination: z.object( { name: z.string(), post_type: text, post_status: text } ).optional(),
	} )
	.transform( ( { source, work, destination, ...flow } ) => ( {
		id: flow.flow_id,
		name: flow.flow_name,
		asks: work && { step: work.step_id, of: work.type },
		bot: work?.agent,
		conversation: work?.session_id,
		source: source?.name,
		reads: source?.url,
		destination: destination && {
			name: destination.name,
			postType: destination.post_type,
			status: destination.post_status,
		},
		group: flow.group === flow.flow_name ? undefined : flow.group,
		owned: flow.owned,
		schedule: flow.schedule,
		paused: ! flow.enabled,
		ownerLeft: flow.paused_reason === 'owner_left' ? true : undefined,
		next: flow.next_run,
		last: flow.last_run,
		running: flow.is_running,
		failed: !! flow.last_run_status?.startsWith( 'failed' ),
	} ) );

const listSchema = z.object( {
	sites: z.array(
		z
			.object( {
				site: z.string(),
				name: z.string(),
				automations: z.array( flowSchema ),
				error: z.string().optional(),
			} )
			.transform( ( { error, ...listed } ) => ( { ...listed, failed: error ? true : undefined } ) )
	),
} );

const ACTIONS: readonly string[] = [
	'automations',
	'automationMessage',
	'changeAutomation',
	'editAutomation',
] satisfies SiteAutomationAction[];

export function isSiteAutomationAction( name: string ): name is SiteAutomationAction {
	return ACTIONS.includes( name );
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

async function getMessage(
	{ automation: id, step, of }: z.infer< typeof messageInput >,
	runAbility: RunAbility
) {
	const output = await runAbility( 'datamachine/get-flows', { flow_id: id } );
	const stepSchema = z.object( {
		flow_step_settings: z.object( { message: text } ).optional().catch( undefined ),
		prompt_queue: z.array( z.object( { prompt: z.string() } ) ).optional(),
	} );
	const found = z
		.object( {
			flows: z.tuple( [ z.object( { flow_config: z.record( z.string(), z.unknown() ) } ) ] ),
		} )
		.safeParse( output );
	const config = stepSchema.safeParse( found.data?.flows[ 0 ].flow_config[ step ] ).data;
	if ( ! config ) throw siteError( siteAbilityError( output ) ?? 'flow_not_found' );
	const prompts = config.prompt_queue ?? [];
	// One that takes turns with several can't be shown as one text, and saving would drop the others.
	if ( of === 'ai' ) return prompts.length > 1 ? null : prompts[ 0 ]?.prompt ?? '';
	return config.flow_step_settings?.message ?? '';
}

export async function runSiteAutomationAction(
	action: SiteAutomationAction,
	input: Record< string, string >,
	runAbility: RunAbility
): Promise< SiteAutomations[] | { message: string | null } | { success: true } > {
	// The site itself, or the one of its network that has the automation.
	const runOn =
		( site: string ): RunAbility =>
		( ability, values ) =>
			runAbility( 'datamachine/run-on-site', { site, ability, input: values } );
	if ( action === 'changeAutomation' ) {
		const { automation: id, on, change: wanted } = changeInput.parse( input );
		await change( runOn( on ), ABILITIES[ wanted ], { flow_id: id } );
		return { success: true };
	}
	if ( action === 'automationMessage' ) {
		const parsed = messageInput.parse( input );
		return { message: await getMessage( parsed, runOn( parsed.on ) ) };
	}
	if ( action === 'editAutomation' ) {
		const { automation: id, on, step, of, name, message, schedule } = editInput.parse( input );
		const run = runOn( on );
		if ( message && step ) {
			await change( run, 'datamachine/update-flow-step', {
				flow_step_id: step,
				...( of === 'ai' ? { user_message: message } : { flow_step_settings: { message } } ),
			} );
		}
		if ( name || schedule ) {
			await change( run, 'datamachine/update-flow', {
				flow_id: id,
				...( name && { flow_name: name } ),
				...( schedule && {
					scheduling_config: {
						...( await getScheduling( id, run ) ),
						interval: 'cron',
						cron_expression: schedule,
					},
				} ),
			} );
		}
		return { success: true };
	}
	const output = await runAbility( 'datamachine/list-automations', {
		network: input.alone !== 'yes',
	} );
	const code = siteAbilityError( output );
	// The site doesn't show its automations to this person.
	if ( code && REFUSED.includes( code ) ) return [];
	if ( code && MISSING.includes( code ) ) {
		// It may not have Data Machine at all, and then it has none.
		const flows = await runAbility( 'datamachine/get-flows', { per_page: 1, output_mode: 'ids' } );
		if ( siteAbilityError( flows ) ) return [];
		throw new RemoteSiteError(
			__( 'Update Data Machine on the site to see its automations.' ),
			'site_automations'
		);
	}
	const listed = listSchema.safeParse( output );
	if ( ! listed.success ) throw siteError( code );
	return listed.data.sites;
}
