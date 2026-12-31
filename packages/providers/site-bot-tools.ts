import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { RemoteSiteError, siteAbilityError } from './errors';
import type { RunAbility } from './site-members';
import type { SiteBotToolsAction } from './types';

// Which tools a bot on a WordPress site may use. The site's Data Machine keeps the choice with the
// bot, and decides who may see and change it.

const ACTIONS: readonly string[] = [ 'botTools', 'setBotTools' ] satisfies SiteBotToolsAction[];

export function isSiteBotToolsAction( name: string ): name is SiteBotToolsAction {
	return ACTIONS.includes( name );
}

const policySchema = z.object( {
	mode: z.enum( [ 'allow', 'deny' ] ),
	tools: z.array( z.string() ),
	categories: z.array( z.string() ),
} );

const inputSchema = z.object( { agent: z.string().min( 1 ) } );
const changeSchema = inputSchema.extend( {
	// JSON; null when the bot may use everything.
	policy: z.string().transform( ( value ) => policySchema.nullable().parse( JSON.parse( value ) ) ),
} );

const agentSchema = z.object( {
	agent: z.object( {
		// PHP sends an empty one as a list.
		agent_config: z.union( [
			z.looseObject( { tool_policy: z.unknown().optional() } ),
			z.tuple( [] ).transform( () => ( { tool_policy: undefined } ) ),
		] ),
	} ),
} );

function failureMessage( code: string | undefined ): string {
	switch ( code ) {
		case 'ability_invalid_permissions':
		case 'rest_ability_cannot_execute':
		case 'rest_forbidden':
			return __( 'Your WordPress account can’t do this on the site.' );
		case 'agent_not_found':
			return __( 'This bot is no longer on the site.' );
		case 'rest_ability_not_found':
		case 'rest_no_route':
			return __( 'The site needs Data Machine to choose a bot’s tools.' );
		// A version that can't change the tools alone finds nothing to change.
		case 'invalid_agent_update':
			return __( 'Update Data Machine on the site to change a bot’s tools.' );
		default:
			return __( 'The site didn’t complete the request.' );
	}
}

/** Reads a bot's tool policy, null when it has none, or replaces it. */
export async function runSiteBotToolsAction(
	action: SiteBotToolsAction,
	input: Record< string, string >,
	runAbility: RunAbility
): Promise< { policy: unknown } > {
	const { agent } = inputSchema.parse( input );
	const output =
		action === 'setBotTools'
			? await runAbility( 'datamachine/update-agent', {
					agent,
					tool_policy: changeSchema.parse( input ).policy ?? {},
			  } )
			: await runAbility( 'datamachine/get-agent', { agent } );
	const result = agentSchema.safeParse( output );
	if ( ! result.success ) {
		throw new RemoteSiteError( failureMessage( siteAbilityError( output ) ), 'site_bot_tools' );
	}
	return { policy: result.data.agent.agent_config.tool_policy ?? null };
}
