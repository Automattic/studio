import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { RemoteSiteError, siteAbilityError } from './errors';
import type { SiteMemberAction, SiteMembers } from './types';

// Who is in a conversation a WordPress site keeps, and when each bot answers there. The site stores
// and applies the settings.

// Settings this version doesn't show are kept, so saving one never drops another.
const policySchema = z.looseObject( {
	respond: z.enum( [ 'always', 'mention', 'never' ] ).optional(),
	criteria: z.string().optional(),
} );

const membersSchema = z.object( {
	can_update: z.boolean(),
	members: z.array(
		z.object( {
			member: z.string(),
			name: z.string().optional(),
			avatar_url: z.string().optional(),
			policy: policySchema.optional(),
			overrides: policySchema.optional(),
		} )
	),
} );

const conversation = z.string().min( 1 );
const membersInput = z.object( { conversation } );
const updateInput = z.object( {
	conversation,
	bot: z.string().min( 1 ),
	policy: z.string().transform( ( value ) => policySchema.parse( JSON.parse( value ) ) ),
} );

const ACTIONS: readonly string[] = [ 'members', 'updateMember' ] satisfies SiteMemberAction[];

export function isSiteMemberAction( name: string ): name is SiteMemberAction {
	return ACTIONS.includes( name );
}

// Runs one of the site's abilities as the user. Returns its result, or `{ error }` with the code
// the site refused with.
export type RunAbility = ( name: string, input: object ) => Promise< unknown >;

function runAction(
	action: SiteMemberAction,
	input: Record< string, string >,
	runAbility: RunAbility
) {
	if ( action === 'members' ) {
		return runAbility( 'agents/list-members', {
			scope: { type: 'session', id: membersInput.parse( input ).conversation },
		} );
	}
	const { conversation: id, bot, policy } = updateInput.parse( input );
	return runAbility( 'agents/update-member', {
		scope: { type: 'session', id },
		member: `agent:${ bot }`,
		operation: 'set',
		policy,
	} );
}

function failureMessage( code: string | undefined ): string {
	switch ( code ) {
		case 'outdated_agents_api':
			return __( 'Update the site’s Agents API to see who is in this conversation.' );
		case 'wordpress_user':
			return __( 'Enter an existing WordPress user in the site’s connection settings.' );
		case 'ability_invalid_permissions':
			return __( 'Your WordPress account can’t do this on the site.' );
		default:
			return __( 'The site didn’t complete the request.' );
	}
}

export async function runSiteMemberAction(
	action: SiteMemberAction,
	input: Record< string, string >,
	runAbility: RunAbility
): Promise< SiteMembers | { success: true } > {
	const output = await runAction( action, input, runAbility );
	if ( action === 'updateMember' ) {
		const updated = z.object( { success: z.literal( true ) } ).safeParse( output );
		if ( updated.success ) {
			return updated.data;
		}
	} else {
		const listed = membersSchema.safeParse( output );
		if ( listed.success ) {
			return {
				canUpdate: listed.data.can_update,
				members: listed.data.members.map(
					( { member, name, avatar_url: avatar, policy, overrides } ) => {
						const [ type, id ] = member.split( /:(.*)/ );
						return type === 'agent'
							? {
									type: 'bot',
									id,
									name: name ?? id,
									avatar,
									policy: policy ?? {},
									overrides: overrides ?? {},
							  }
							: { type: 'person', id, name: name ?? __( 'Unknown person' ), avatar };
					}
				),
			};
		}
		// Versions before names and `can_update` list members without them.
		if ( z.object( { members: z.array( z.unknown() ) } ).safeParse( output ).success ) {
			throw new RemoteSiteError( failureMessage( 'outdated_agents_api' ), 'site_members' );
		}
	}
	throw new RemoteSiteError( failureMessage( siteAbilityError( output ) ), 'site_members' );
}
