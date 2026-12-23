import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { RemoteSiteError } from './errors';
import { SITE_AGENTS_PHP, SITE_USER_PHP, siteAgentsSchema } from './site-agent';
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
	agents: siteAgentsSchema,
	canInviteToAll: z.boolean(),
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

// Defines `$run( $ability, $input )`, which prints an error and exits when the site refuses.
const SETUP_PHP = `$fail = static function ( $code ) {
	echo json_encode( array( 'error' => $code ) );
	exit;
};
if ( ! function_exists( 'wp_get_ability' ) || ! wp_get_ability( 'agents/create-invite' ) ) {
	$fail( 'outdated_agents_api' );
}
${ SITE_USER_PHP }
if ( ! $user ) {
	$fail( 'wordpress_user' );
}
wp_set_current_user( $user->ID );
$run = static function ( $name, $input ) use ( $fail ) {
	$ability = wp_get_ability( $name );
	$result = $ability ? $ability->execute( $input ) : new WP_Error( 'outdated_agents_api' );
	if ( is_wp_error( $result ) ) {
		$fail( $result->get_error_code() );
	}
	return $result;
};`;

// Listing a channel's invites is allowed only for someone who can invite people to it.
const LIST_PHP = `${ SITE_AGENTS_PHP }
$channels = array();
$invites = array();
$cursor = 0;
do {
	$page = $run( 'agents/list-channels', array( 'cursor' => $cursor, 'limit' => 100 ) );
	foreach ( $page['channels'] as $channel ) {
		if ( '' !== $channel['connector'] || 'channel' !== $channel['kind'] ) {
			continue;
		}
		$pending = wp_get_ability( 'agents/list-invites' )->execute( array( 'channel_id' => $channel['id'] ) );
		if ( ! is_wp_error( $pending ) ) {
			$channels[] = array( 'id' => $channel['id'], 'name' => $channel['name'] );
			$invites = array_merge( $invites, $pending['invites'] );
		}
	}
	$cursor = $page['next_cursor'];
} while ( $cursor );
$all = defined( 'WP_Agent_Access::ALL_AGENTS' ) && current_user_can( 'manage_options' );
echo json_encode( array( 'agents' => $agents, 'canInviteToAll' => $all, 'channels' => $channels, 'invites' => $invites ) );`;

function abilityPhp( name: string, input: object ): string {
	const encoded = Buffer.from( JSON.stringify( input ) ).toString( 'base64' );
	return `echo json_encode( $run( '${ name }', json_decode( base64_decode( '${ encoded }' ), true ) ) );`;
}

function actionPhp( action: SiteInviteAction, input: Record< string, string > ): string {
	switch ( action ) {
		case 'invites':
			return LIST_PHP;
		case 'createChannel': {
			const { name, agents } = createChannelInput.parse( input );
			// A channel's own agent answers every message. With several, each answers when mentioned.
			return abilityPhp( 'agents/create-channel', {
				name,
				...( agents.length === 1 && { agent: agents[ 0 ] } ),
			} );
		}
		case 'createInvite': {
			const { channel, agents, email, role } = createInviteInput.parse( input );
			return abilityPhp( 'agents/create-invite', {
				channel_id: channel,
				agents,
				...( email && { email, send_email: true } ),
				...( role && { role } ),
			} );
		}
		case 'cancelInvite':
			return abilityPhp( 'agents/cancel-invite', { id: cancelInviteInput.parse( input ).invite } );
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
	// Runs PHP on the site as `SiteAgentAccess.runPhp` does.
	runPhp: ( php: string ) => Promise< unknown >
): Promise< SiteInvites | SiteInviteChannel | CreatedSiteInvite | { success: true } > {
	const output = await runPhp( `${ SETUP_PHP }\n${ actionPhp( action, input ) }` );
	const result = OUTPUTS[ action ].safeParse( output );
	if ( result.success ) {
		return result.data;
	}
	const failure = z.object( { error: z.string() } ).safeParse( output );
	throw new RemoteSiteError( failureMessage( failure.data?.error ), 'site_invite' );
}
