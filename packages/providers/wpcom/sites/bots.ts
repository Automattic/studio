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

async function startThread( auth: SiteAuth, agent: string, channel: string ) {
	const { session } = await runAbility(
		auth,
		'agents/create-conversation-session',
		{ agent, session_owner: { type: 'channel', key: channel } },
		z.object( { session: z.object( { session_id: z.string() } ) } )
	);
	return session.session_id;
}

// The bot introduces itself in the site's first channel, which also shows that it runs there.
// Resolves with that channel.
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
	const conversation = await startThread( auth, agent, String( channel.id ) );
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
	return String( channel.id );
}

const messageStepSchema = z.object( {
	step_type: z.literal( 'message' ),
	flow_step_settings: z.looseObject( { session_id: z.string() } ),
} );

const listAutomations = async ( auth: SiteAuth, agent_id: number ) =>
	(
		await runAbility(
			auth,
			'datamachine/get-flows',
			{ agent_id, per_page: 0 },
			z.object( {
				flows: z.array(
					z.object( {
						flow_id: z.coerce.number(),
						pipeline_id: z.coerce.number(),
						flow_config: z.record( z.string(), z.unknown() ),
					} )
				),
			} )
		)
	).flows;

// An older Data Machine takes the automations and then can't run them.
async function checkAutomationsRun( auth: SiteAuth ) {
	const { step_types } = await runAbility(
		auth,
		'datamachine/get-step-types',
		{},
		z.object( { step_types: z.record( z.string(), z.unknown() ) } )
	);
	if ( ! step_types.message ) {
		throw new RemoteSiteError(
			__( 'This site can’t run the bot’s automations yet. Update its plugins, then try again.' )
		);
	}
}

// Each automation gets a thread of its own beside the hello.
async function turnOnAutomations(
	auth: SiteAuth,
	{ id, running }: MovingBot,
	agent_id: number,
	channel: string
) {
	for ( const { flow_id, flow_config } of await listAutomations( auth, agent_id ) ) {
		for ( const [ flow_step_id, step ] of Object.entries( flow_config ) ) {
			const { data } = messageStepSchema.safeParse( step );
			if ( ! data ) continue;
			const settings = data.flow_step_settings;
			await runAbility(
				auth,
				'datamachine/update-flow-step',
				{
					flow_step_id,
					flow_step_settings: {
						...settings,
						session_id: await startThread( auth, id, channel ),
					},
				},
				z.object( { success: z.literal( true ) } )
			);
			if ( running.includes( settings.session_id ) ) {
				await runAbility(
					auth,
					'datamachine/resume-flow',
					{ flow_id },
					z.object( { success: z.literal( true ) } )
				);
			}
		}
	}
}

async function removeBot( auth: SiteAuth, agent_id: number ) {
	for ( const { pipeline_id } of await listAutomations( auth, agent_id ).catch( () => [] ) ) {
		await runAbility( auth, 'datamachine/delete-pipeline', { pipeline_id }, z.unknown() ).catch(
			() => undefined
		);
	}
	await runAbility(
		auth,
		'datamachine/delete-agent',
		{ agent_id, delete_files: true },
		z.unknown()
	).catch( () => undefined );
}

/**
 * Resolves once the bot has said hello on the site and its automations run there. When that fails,
 * the site is left without it.
 */
export async function moveBotToSite(
	auth: SiteAuth,
	bot: MovingBot,
	send: SendMessage
): Promise< void > {
	await turnOnBots( auth );
	if ( ( await listConversationAgents( auth ) ).some( ( { id } ) => id === bot.id ) ) {
		throw new RemoteSiteError(
			__( 'The site already has a bot with this name. Choose another site.' )
		);
	}
	const hasAutomations = Array.isArray( bot.bundle.flows ) && bot.bundle.flows.length > 0;
	if ( hasAutomations ) {
		await checkAutomationsRun( auth );
	}
	const { agent_id } = await runAbility(
		auth,
		'datamachine/import-agent',
		{ bundle: bot.bundle, slug: bot.id, on_conflict: 'error' },
		z.object( { success: z.literal( true ), agent_id: z.number() } )
	);
	try {
		const channel = await sayHello( auth, bot.id, send );
		if ( hasAutomations ) {
			await turnOnAutomations( auth, bot, agent_id, channel );
		}
	} catch ( error ) {
		await removeBot( auth, agent_id );
		throw error;
	}
}
