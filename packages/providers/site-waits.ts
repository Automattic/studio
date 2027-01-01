import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { RemoteSiteError, siteAbilityError } from './errors';
import type { RunAbility } from './site-members';

const id = z.string().min( 1 );

export async function canChatWithBot( input: Record< string, string >, run: RunAbility ) {
	const values = z.object( { agent: id } ).parse( input );
	return z
		.object( { can_chat: z.literal( true ) } )
		.safeParse( await run( 'agents/can-access-agent', values ) ).success;
}

export async function requestSiteWait( input: Record< string, string >, run: RunAbility ) {
	const values = z
		.object( {
			session_id: id,
			agent: id,
			wait_id: id,
			action: z.enum( [ 'wake_now', 'cancel' ] ),
			request_id: id,
		} )
		.parse( input );
	const output = await run( 'agents/request-chat-wait', values );
	if ( siteAbilityError( output ) === 'agents_chat_wait_not_found' ) return 'gone';
	if ( z.object( { accepted: z.literal( true ) } ).safeParse( output ).success ) return 'accepted';
	throw new RemoteSiteError( __( 'The site didn’t accept the request.' ), 'site_wait' );
}
