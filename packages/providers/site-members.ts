import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { RemoteSiteError, siteAbilityError } from './errors';
import type { SiteBotAccess, SiteMemberAction, SiteMembers } from './types';

// Who is in a conversation a WordPress site keeps, and when each bot answers there. The site stores
// and applies the settings.

// Settings this version doesn't show are kept, so saving one never drops another.
const policySchema = z.record( z.string(), z.unknown() );

const memberListSchema = z.object( {
	members: z.array(
		z.object( {
			member: z.string(),
			name: z.string().optional(),
			avatar_url: z.string().optional(),
			policy: policySchema.optional(),
			overrides: policySchema.optional(),
			policy_source: z.record( z.string(), z.string() ).optional(),
			inherited: z.boolean().optional(),
			can_chat: z.boolean().optional(),
		} )
	),
} );

const membersSchema = memberListSchema.extend( { can_update: z.boolean() } );
const organizationPageSchema = memberListSchema.extend( {
	has_more: z.boolean(),
	can_update: z.boolean().optional(),
} );

const conversation = z.string().min( 1 );
// A channel's own settings, or those of one conversation.
const scopeInput = z.union( [
	z.object( { channel: z.string().regex( /^[1-9]\d*$/ ) } ),
	z.object( { conversation } ),
] );
const updateInput = z.object( {
	bot: z.string().min( 1 ),
	policy: z.string().transform( ( value ) => policySchema.nullable().parse( JSON.parse( value ) ) ),
} );

const memberInput = z.object( { member: z.string().regex( /^(user|agent):./ ) } );

const agentInput = z.object( {
	agent: z
		.string()
		.min( 1 )
		.refine( ( id ) => id !== '*' ),
} );
const accessInput = agentInput.extend( {
	user_id: z
		.string()
		.regex( /^[1-9]\d*$/ )
		.transform( Number )
		.pipe( z.int().positive() ),
} );

const ACTIONS: readonly string[] = [
	'members',
	'organizationMembers',
	'updateSiteBotDefault',
	'updateMember',
	'addMember',
	'removeMember',
	'listAgentUsers',
	'grantAgentAccess',
	'revokeAgentAccess',
] satisfies SiteMemberAction[];

export function isSiteMemberAction( name: string ): name is SiteMemberAction {
	return ACTIONS.includes( name );
}

// Runs one of the site's abilities as the user. Returns its result, or `{ error }` with the code
// the site refused with.
export type RunAbility = ( name: string, input: object ) => Promise< unknown >;

function scopeOf( input: Record< string, string > ) {
	const target = scopeInput.parse( input );
	return 'channel' in target
		? { type: 'channel', id: target.channel }
		: { type: 'session', id: target.conversation };
}

const grantsSchema = z.object( {
	users: z.array( z.object( { user_id: z.number(), role: z.string() } ) ),
} );

const canChat = ( { role }: { role: string } ) => role === 'operator' || role === 'admin';

async function listAgentUsers(
	input: Record< string, string >,
	runAbility: RunAbility
): Promise< SiteBotAccess > {
	const { agent } = agentInput.parse( input );
	const output = await runAbility( 'agents/list-agent-users', { agent } );
	const grants = grantsSchema.safeParse( output );
	if ( ! grants.success ) throw botAccessError( output );

	// A bot operator can read the bot's grants even when the site-wide list is refused.
	const wildcard = grantsSchema.safeParse(
		await runAbility( 'agents/list-agent-users', { agent: '*' } ).catch( () => undefined )
	);
	const people = new Map< string, boolean >();
	for ( const grant of grants.data.users.filter( canChat ) )
		people.set( String( grant.user_id ), false );
	for ( const grant of wildcard.data?.users.filter( canChat ) ?? [] )
		people.set( String( grant.user_id ), true );
	return { people: Array.from( people, ( [ id, allBots ] ) => ( { id, allBots } ) ) };
}

// Granting replaces the role a person has, so one who can already chat is left alone.
async function grantAgentAccess(
	{ agent, user_id }: z.infer< typeof accessInput >,
	runAbility: RunAbility
) {
	const output = await runAbility( 'agents/list-agent-users', { agent } );
	const grants = grantsSchema.safeParse( output );
	if ( ! grants.success ) return output;
	const alreadyCanChat = grants.data.users.some(
		( grant ) => grant.user_id === user_id && canChat( grant )
	);
	return alreadyCanChat
		? { granted: true }
		: runAbility( 'agents/grant-agent-access', { agent, user_id, role: 'operator' } );
}

async function runAction(
	action: Exclude< SiteMemberAction, 'organizationMembers' | 'listAgentUsers' >,
	input: Record< string, string >,
	runAbility: RunAbility
) {
	if ( action === 'members' ) {
		return runAbility( 'agents/list-members', { scope: scopeOf( input ) } );
	}
	if ( action === 'grantAgentAccess' ) {
		return grantAgentAccess( accessInput.parse( input ), runAbility );
	}
	if ( action === 'revokeAgentAccess' ) {
		return runAbility( 'agents/revoke-agent-access', accessInput.parse( input ) );
	}
	if ( action === 'updateSiteBotDefault' ) {
		const { bot, policy } = updateInput.parse( input );
		const scope = { type: 'site' };
		const listed = organizationPageSchema.safeParse(
			await runAbility( 'agents/list-members', { scope } )
		);
		if ( ! listed.data?.can_update ) return { error: 'ability_invalid_permissions' };
		return runAbility( 'agents/update-member', {
			scope,
			member: `agent:${ bot }`,
			operation: policy === null ? 'remove' : 'set',
			...( policy !== null && { policy } ),
		} );
	}
	if ( action !== 'updateMember' ) {
		return runAbility( 'agents/update-member', {
			scope: scopeOf( input ),
			member: memberInput.parse( input ).member,
			operation: action === 'addMember' ? 'set' : 'remove',
		} );
	}
	const { bot, policy } = updateInput.parse( input );
	const scope = scopeOf( input );
	if ( policy?.continue === 'addressed' ) {
		const listed = membersSchema.safeParse( await runAbility( 'agents/list-members', { scope } ) );
		if ( ! listed.data?.members.some( ( member ) => member.policy_source !== undefined ) ) {
			return { error: 'outdated_agents_api' };
		}
	}
	return runAbility( 'agents/update-member', {
		scope,
		member: `agent:${ bot }`,
		operation: 'set',
		...( policy !== null && { policy } ),
	} );
}

function failureMessage( code: string | undefined ): string {
	switch ( code ) {
		case 'outdated_agents_api':
			return __( 'Update the site’s Agents API to see who is in this conversation.' );
		case 'wordpress_user':
			return __( 'Enter an existing WordPress user in the site’s connection settings.' );
		case 'ability_invalid_permissions':
		case 'agents_conversation_session_owner_forbidden':
		case 'rest_forbidden':
			return __( 'Your WordPress account can’t do this on the site.' );
		default:
			return __( 'The site didn’t complete the request.' );
	}
}

function botAccessError( output: unknown ) {
	const code = siteAbilityError( output );
	let message: string;
	switch ( code ) {
		case 'agents_access_last_admin':
			message = __( 'You can’t remove the bot’s last admin.' );
			break;
		case 'outdated_agents_api':
		case 'rest_ability_not_found':
		case 'rest_no_route':
			message = __( 'Update the site’s Agents API to manage who can chat.' );
			break;
		case 'agents_access_forbidden':
		case 'permission_denied':
		case 'rest_ability_cannot_execute':
			message = failureMessage( 'ability_invalid_permissions' );
			break;
		default:
			message = failureMessage( code );
	}
	return new RemoteSiteError( message, 'site_members' );
}

function toMember( {
	member,
	name,
	avatar_url: avatar,
	policy,
	overrides,
	policy_source: policySource,
	inherited,
	can_chat: canChat,
}: z.infer< typeof memberListSchema >[ 'members' ][ number ] ): SiteMembers[ 'members' ][ number ] {
	const [ type, id ] = member.split( /:(.*)/ );
	return type === 'agent'
		? {
				type: 'bot',
				id,
				name: name ?? id,
				avatar,
				policy: policy ?? {},
				overrides: overrides ?? {},
				...( policySource && { policySource } ),
				inherited,
				...( canChat !== undefined && { canChat } ),
		  }
		: { type: 'person', id, name: name ?? __( 'Unknown person' ), avatar, inherited };
}

function organizationFailureMessage( code: string | undefined ): string {
	switch ( code ) {
		case 'ability_invalid_permissions':
		case 'agents_site_roster_forbidden':
			return __( 'Only members of the site’s team can see this list.' );
		case 'outdated_agents_api':
		case 'ability_invalid_input':
		case 'agents_member_invalid_scope':
		case 'rest_invalid_param':
		case 'rest_no_route':
			return __( 'Update the site’s Agents API to see the organization’s members.' );
		default:
			return failureMessage( code );
	}
}

async function listOrganizationMembers( runAbility: RunAbility ): Promise< SiteMembers > {
	const members: SiteMembers[ 'members' ] = [];
	const limit = 100;
	while ( true ) {
		const output = await runAbility( 'agents/list-members', {
			scope: { type: 'site' },
			limit,
			offset: members.length,
		} );
		const page = organizationPageSchema.safeParse( output );
		if ( ! page.success ) {
			throw new RemoteSiteError(
				organizationFailureMessage( siteAbilityError( output ) ),
				'site_members'
			);
		}
		members.push( ...page.data.members.map( toMember ) );
		if ( ! page.data.has_more ) return { members, canUpdate: page.data.can_update === true };
		if ( ! page.data.members.length ) {
			throw new RemoteSiteError( failureMessage( undefined ), 'site_members' );
		}
	}
}

export async function runSiteMemberAction(
	action: SiteMemberAction,
	input: Record< string, string >,
	runAbility: RunAbility
): Promise< SiteMembers | SiteBotAccess | { success: true } > {
	if ( action === 'organizationMembers' ) return listOrganizationMembers( runAbility );
	if ( action === 'listAgentUsers' ) return listAgentUsers( input, runAbility );
	let output = await runAction( action, input, runAbility );
	let readOnly = false;
	if (
		action === 'members' &&
		input.channel &&
		input.conversation &&
		[
			'ability_invalid_permissions',
			'agents_conversation_session_owner_forbidden',
			'rest_forbidden',
		].includes( siteAbilityError( output ) ?? '' )
	) {
		output = await runAction( action, { conversation: input.conversation }, runAbility );
		readOnly = true;
	}
	if ( action === 'grantAgentAccess' ) {
		if ( z.object( { granted: z.literal( true ) } ).safeParse( output ).success ) {
			return { success: true };
		}
		throw botAccessError( output );
	} else if ( action === 'revokeAgentAccess' ) {
		if ( z.object( { revoked: z.literal( true ) } ).safeParse( output ).success ) {
			return { success: true };
		}
		throw botAccessError( output );
	} else if ( action !== 'members' ) {
		const updated = z.object( { success: z.literal( true ) } ).safeParse( output );
		if ( updated.success ) {
			return updated.data;
		}
	} else {
		const listed = membersSchema.safeParse( output );
		if ( listed.success ) {
			return {
				canUpdate: ! readOnly && listed.data.can_update,
				members: listed.data.members.map( toMember ),
			};
		}
		// Versions before names and `can_update` list members without them.
		if ( z.object( { members: z.array( z.unknown() ) } ).safeParse( output ).success ) {
			throw new RemoteSiteError( failureMessage( 'outdated_agents_api' ), 'site_members' );
		}
	}
	throw new RemoteSiteError( failureMessage( siteAbilityError( output ) ), 'site_members' );
}
