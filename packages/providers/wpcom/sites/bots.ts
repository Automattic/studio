import { __, sprintf } from '@wordpress/i18n';
import { z } from 'zod';
import { RemoteSiteError } from '../../errors';
import { getSiteConversation, listConversationAgents, type SiteAuth } from './agent';
import { jetpackBridgeInnerBody, postJetpackBridge } from './jetpack-bridge';
import type { MovingBot, SiteConversationMessage } from '../../types';

// Moves a bot from the organization's home on this computer to a live WordPress.com site, where it
// runs without the computer. WordPress.com says which sites can have bots.

type SendMessage = (
	agentId: string,
	conversationId: string,
	message: SiteConversationMessage
) => Promise< void >;

// WordPress.com reaches all of a site's conversations through its main agent, whoever answers.
const MAIN_AGENT = 'site-agent';
const POLL_INTERVAL_MS = 5_000;
const READY_TIMEOUT_MS = 10 * 60_000;

const runtimeSchema = z.object( {
	enabled: z.boolean(),
	state: z.string().nullish(),
	error: z.unknown().optional(),
} );

async function requestRuntime( { token, blogId }: SiteAuth, method: 'GET' | 'POST' ) {
	const response = await fetch(
		`https://public-api.wordpress.com/wpcom/v2/sites/${ blogId }/managed-agent-runtime/site-agent`,
		{ method, headers: { Authorization: `Bearer ${ token }` } }
	);
	if ( response.status === 403 ) {
		throw new RemoteSiteError( __( 'This site can’t run bots yet. Choose another site.' ) );
	}
	if ( ! response.ok ) {
		throw new RemoteSiteError(
			sprintf(
				/* translators: %d: an HTTP status code. */
				__( 'WordPress.com couldn’t get the site ready for bots (%d). Try again.' ),
				response.status
			)
		);
	}
	return runtimeSchema.parse( await response.json() );
}

const isReady = ( { enabled, state }: z.infer< typeof runtimeSchema > ) =>
	enabled && state === 'ready';

async function turnOnBots( auth: SiteAuth ) {
	if ( isReady( await requestRuntime( auth, 'GET' ) ) ) {
		return;
	}
	let status = await requestRuntime( auth, 'POST' );
	const deadline = Date.now() + READY_TIMEOUT_MS;
	while ( ! isReady( status ) ) {
		if ( status.error || Date.now() > deadline ) {
			throw new RemoteSiteError(
				__( 'WordPress.com couldn’t get the site ready for bots. Try again.' )
			);
		}
		await new Promise( ( resolve ) => setTimeout( resolve, POLL_INTERVAL_MS ) );
		status = await requestRuntime( auth, 'GET' );
	}
}

async function runAbility< T >(
	{ token, blogId }: SiteAuth,
	name: string,
	input: Record< string, unknown >,
	schema: z.ZodType< T >
): Promise< T > {
	const body = jetpackBridgeInnerBody(
		await postJetpackBridge( blogId, token, `/wp-abilities/v1/abilities/${ name }/run/`, { input } )
	);
	const answer = z.object( { data: schema } ).safeParse( body );
	if ( ! answer.success ) {
		const reason = z
			.object( { error: z.string().optional(), message: z.string().optional() } )
			.safeParse( body ).data;
		throw new Error( `${ name }: ${ reason?.message ?? reason?.error ?? 'unexpected answer' }` );
	}
	return answer.data.data;
}

// The bot introduces itself in the site's first channel, which also shows that it runs there.
async function sayHello( auth: SiteAuth, agent: string, send: SendMessage ) {
	const channelSchema = z.object( { id: z.number(), kind: z.string(), connector: z.string() } );
	const { channels } = await runAbility(
		auth,
		'agents/list-channels',
		{},
		z.object( { channels: z.array( channelSchema ) } )
	);
	const channel =
		channels.find( ( { kind, connector } ) => kind === 'channel' && ! connector ) ??
		(
			await runAbility(
				auth,
				'agents/create-channel',
				{ name: __( 'General' ), agent },
				z.object( { channel: channelSchema } )
			)
		).channel;
	const {
		session: { session_id: conversation },
	} = await runAbility(
		auth,
		'agents/create-conversation-session',
		{ agent, session_owner: { type: 'channel', key: String( channel.id ) } },
		z.object( { session: z.object( { session_id: z.string() } ) } )
	);
	await send( MAIN_AGENT, conversation, {
		text: __(
			'You live on this site now. Say hello, and what you can help with, in a sentence or two.'
		),
		mentions: [ { type: 'agent', id: agent } ],
	} );
	const { messages } = await getSiteConversation( auth, MAIN_AGENT, conversation );
	if ( ! messages.some( ( message ) => message.agent === agent ) ) {
		throw new RemoteSiteError( __( 'The bot didn’t answer on the site. Try again.' ) );
	}
}

/** Resolves once the bot has said hello on the site. When that fails, the site is left without it. */
export async function moveBotToSite(
	auth: SiteAuth,
	bot: MovingBot,
	send: SendMessage
): Promise< void > {
	await turnOnBots( auth );
	if ( ( await listConversationAgents( auth ) ).some( ( { id } ) => id === bot.id ) ) {
		if ( bot.arriving ) {
			return sayHello( auth, bot.id, send );
		}
		throw new RemoteSiteError(
			__( 'The site already has a bot with this name. Choose another site.' )
		);
	}
	const bundle = await bot.export();
	await bot.setArriving( true );
	const { agent_id } = await runAbility(
		auth,
		'datamachine/import-agent',
		{ bundle, slug: bot.id, on_conflict: 'error' },
		z.object( { success: z.literal( true ), agent_id: z.number() } )
	);
	try {
		await sayHello( auth, bot.id, send );
	} catch ( error ) {
		await runAbility(
			auth,
			'datamachine/delete-agent',
			{ agent_id, delete_files: true },
			z.unknown()
		).then(
			() => bot.setArriving( false ),
			() => undefined
		);
		throw error;
	}
}
