import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { RemoteSiteError, siteAbilityError } from './errors';
import type { RunAbility } from './site-members';
import type { SiteAutomation, SiteAutomationAction } from './types';

// What bots do by themselves on a WordPress site. Each automation is a flow in the site's Data Machine
// that ends with a message to a bot. The site decides who may see and change them.

const ABILITIES = {
	pause: 'datamachine/pause-flow',
	resume: 'datamachine/resume-flow',
	delete: 'datamachine/delete-flow',
};

const REFUSED = [ 'ability_invalid_permissions', 'rest_ability_cannot_execute', 'rest_forbidden' ];
const MISSING = [ 'outdated_agents_api', 'rest_ability_not_found', 'rest_no_route' ];

const changeInput = z.object( {
	automation: z
		.string()
		.regex( /^[1-9]\d*$/ )
		.transform( Number ),
	change: z.enum( [ 'pause', 'resume', 'delete' ] ),
} );

const text = z.string().nullish();

const messageSchema = z.object( {
	step_type: z.literal( 'message' ),
	flow_step_settings: z.object( { agent: text, session_id: text } ),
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
} );

const ACTIONS: readonly string[] = [
	'automations',
	'changeAutomation',
] satisfies SiteAutomationAction[];

export function isSiteAutomationAction( name: string ): name is SiteAutomationAction {
	return ACTIONS.includes( name );
}

function toAutomation( flow: z.infer< typeof flowSchema > ): SiteAutomation | [] {
	const steps = Object.values( flow.flow_config );
	const message = steps.map( ( step ) => messageSchema.safeParse( step ).data ).find( Boolean );
	if ( ! message ) return [];
	const { interval, cron_expression, webhook_enabled, paused_reason } = flow.scheduling_config;
	const { agent, session_id } = message.flow_step_settings;
	return {
		id: flow.flow_id,
		name: flow.flow_name,
		bot: agent || undefined,
		conversation: session_id || undefined,
		schedule: cron_expression || ( webhook_enabled ? 'webhook' : interval || 'manual' ),
		reads: steps
			.flatMap( ( step ) => readsSchema.safeParse( step ).data?.settings_display ?? [] )
			.map( ( { display_value } ) => display_value )
			.find(
				( value ): value is string => typeof value === 'string' && /^https?:\/\//.test( value )
			),
		paused: ! flow.enabled,
		ownerLeft: ! flow.enabled && paused_reason === 'owner_left' ? true : undefined,
		next: flow.next_run,
		last: flow.last_run,
		failed: !! flow.last_run_status?.startsWith( 'failed' ),
	};
}

export async function runSiteAutomationAction(
	action: SiteAutomationAction,
	input: Record< string, string >,
	runAbility: RunAbility
): Promise< SiteAutomation[] | { success: true } > {
	if ( action === 'changeAutomation' ) {
		const { automation, change } = changeInput.parse( input );
		const output = await runAbility( ABILITIES[ change ], { flow_id: automation } );
		if ( z.object( { success: z.literal( true ) } ).safeParse( output ).success ) {
			return { success: true };
		}
		const code = siteAbilityError( output );
		throw new RemoteSiteError(
			code === 'flows_not_found' || code === 'flow_not_found'
				? __( 'This automation is no longer on the site.' )
				: code && REFUSED.includes( code )
				? __( 'Your WordPress account can’t do this on the site.' )
				: __( 'The site didn’t complete the request.' ),
			'site_automations'
		);
	}
	// Older versions ignore the step type and return every flow.
	const output = await runAbility( 'datamachine/get-flows', { step_type: 'message', per_page: 0 } );
	// The site doesn't have Data Machine, or doesn't show its automations to this person.
	const code = siteAbilityError( output );
	if ( code && [ ...REFUSED, ...MISSING ].includes( code ) ) return [];
	const listed = z.object( { flows: z.array( flowSchema ) } ).safeParse( output );
	if ( ! listed.success ) {
		throw new RemoteSiteError( __( 'The site didn’t complete the request.' ), 'site_automations' );
	}
	return listed.data.flows.flatMap( toAutomation );
}
