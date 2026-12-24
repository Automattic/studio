import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { RemoteSiteError, siteAbilityError } from './errors';
import type { RunAbility } from './site-members';
import type { CreatedSiteInvite, SiteInviteAction, SiteInviteChannel, SiteInvites } from './types';

// Inviting people to a WordPress site's channels and agents, with the site's own Agents API. The
// site decides who may invite and what an invite can give; Studio runs its abilities as the user's
// WordPress account there.

const inviteSchema = z.object( {
	id: z.number(),
	channel_id: z.number(),
	agents: z.array( z.string() ),
	role: z.string(),
	email: z.string(),
	expires_gmt: z.string(),
} );

const invitesSchema = z.object( {
	agents: z.array( z.object( { id: z.string(), name: z.string() } ) ),
	canInviteToAll: z.boolean(),
	emailOnly: z.boolean().default( false ),
	channels: z.array( z.object( { id: z.number(), name: z.string() } ) ),
	invites: z.array( inviteSchema ),
} );

const channelSchema = z.object( { channel: z.object( { id: z.number(), name: z.string() } ) } );

const createdSchema = z.object( {
	invite: inviteSchema,
	url: z.string(),
	email_sent: z.boolean(),
} );

const id = z.coerce.number().int().positive();
const slugs = z.string().transform( ( value ) => value.split( ',' ).filter( Boolean ) );

const createChannelInput = z.object( { name: z.string().trim().min( 1 ), agents: slugs } );
const createInviteInput = z.object( {
	channel: id,
	agents: slugs,
	email: z.string().trim().default( '' ),
	role: z.enum( [ '', 'editor' ] ).default( '' ),
} );
const cancelInviteInput = z.object( { invite: id } );

const ACTIONS: readonly string[] = [
	'invites',
	'createChannel',
	'createInvite',
	'cancelInvite',
] satisfies SiteInviteAction[];

export function isSiteInviteAction( name: string ): name is SiteInviteAction {
	return ACTIONS.includes( name );
}

// How Studio reaches a site: what its user can invite people to, as `SiteInvites` describes it, and
// the site's abilities.
export interface SiteInviteAccess {
	list: () => Promise< unknown >;
	runAbility: RunAbility;
}

function runAction(
	action: SiteInviteAction,
	input: Record< string, string >,
	{ list, runAbility }: SiteInviteAccess
): Promise< unknown > {
	switch ( action ) {
		case 'invites':
			return list();
		case 'createChannel': {
			const { name, agents } = createChannelInput.parse( input );
			// A channel's own agent answers every message. With several, each answers when mentioned.
			return runAbility( 'agents/create-channel', {
				name,
				...( agents.length === 1 && { agent: agents[ 0 ] } ),
			} );
		}
		case 'createInvite': {
			const { channel, agents, email, role } = createInviteInput.parse( input );
			return runAbility( 'agents/create-invite', {
				channel_id: channel,
				agents,
				...( email && { email, send_email: true } ),
				...( role && { role } ),
			} );
		}
		case 'cancelInvite':
			return runAbility( 'agents/cancel-invite', { id: cancelInviteInput.parse( input ).invite } );
	}
}

const OUTPUTS = {
	invites: invitesSchema,
	createChannel: channelSchema.transform( ( { channel } ) => channel ),
	createInvite: createdSchema,
	cancelInvite: z.object( { success: z.literal( true ) } ),
};

function failureMessage( code: string | undefined ): string {
	switch ( code ) {
		case 'outdated_agents_api':
		case 'rest_ability_not_found':
			return __( 'Update the site’s Agents API to invite people.' );
		case 'wordpress_user':
			return __( 'Enter an existing WordPress user in the site’s connection settings.' );
		case 'agents_invite_forbidden':
			return __( 'Your WordPress account can’t give people this access.' );
		case 'agents_invite_invalid_email':
			return __( 'Enter a valid email address.' );
		case 'agents_invite_not_pending':
			return __( 'This invite was already accepted.' );
		case 'ability_invalid_permissions':
			return __( 'Your WordPress account can’t do this on the site.' );
		default:
			return __( 'The site didn’t complete the request.' );
	}
}

export async function runSiteInviteAction(
	action: SiteInviteAction,
	input: Record< string, string >,
	access: SiteInviteAccess
): Promise< SiteInvites | SiteInviteChannel | CreatedSiteInvite | { success: true } > {
	const output = await runAction( action, input, access );
	const result = OUTPUTS[ action ].safeParse( output );
	if ( result.success ) {
		return result.data;
	}
	throw new RemoteSiteError( failureMessage( siteAbilityError( output ) ), 'site_invite' );
}
