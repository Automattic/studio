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

type ExportedBot = Awaited< ReturnType< MovingBot[ 'export' ] > >;

const messageStepSchema = z.object( {
	step_type: z.literal( 'message' ),
	flow_step_settings: z.looseObject( { session_id: z.string() } ),
} );

const fetchStepSchema = z.object( {
	step_type: z.literal( 'fetch' ),
	handler_slugs: z.tuple( [ z.string() ] ),
	handler_configs: z.record( z.string(), z.record( z.string(), z.unknown() ) ),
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

// The bot has seen what a feed or a site has now, so only what comes after it is new there.
async function skipSeenItems( auth: SiteAuth, flow_step_id: string, step: unknown ) {
	const { data } = fetchStepSchema.safeParse( step );
	if ( ! data ) return;
	const [ handler_slug ] = data.handler_slugs;
	const { packets } = await runAbility(
		auth,
		'datamachine/test-handler',
		{ handler_slug, config: { ...data.handler_configs[ handler_slug ], max_items: 0 }, limit: 0 },
		z.object( {
			packets: z.array(
				z.object( {
					metadata: z.object( {
						handler: z.string().optional(),
						item_identifier: z.coerce.string().optional(),
					} ),
				} )
			),
		} )
	);
	const seen = packets.flatMap( ( { metadata } ) => metadata.item_identifier ?? [] );
	if ( seen.length ) {
		await runAbility(
			auth,
			'datamachine/mark-items-processed',
			{
				flow_step_id,
				source_type: packets[ 0 ].metadata.handler ?? handler_slug,
				item_identifiers: seen,
			},
			z.object( { success: z.literal( true ) } )
		);
	}
}

// Each automation gets a thread of its own beside the hello. One that reads what the site can't
// reach, such as another site on the computer, stays paused. One that no longer has its chat on the
// computer was done by a move that was interrupted.
async function turnOnAutomations(
	auth: SiteAuth,
	id: string,
	agent_id: number,
	{ running, paused }: Pick< ExportedBot, 'running' | 'paused' >,
	channel: string
) {
	for ( const { flow_id, flow_config } of await listAutomations( auth, agent_id ) ) {
		const steps = Object.entries( flow_config );
		const message = steps
			.map( ( [ flow_step_id, step ] ) => ( {
				flow_step_id,
				settings: messageStepSchema.safeParse( step ).data?.flow_step_settings,
			} ) )
			.find( ( { settings } ) => settings );
		if ( ! message?.settings ) continue;
		const { session_id } = message.settings;
		if ( ! running.includes( session_id ) && ! paused.includes( session_id ) ) continue;
		const readable = await Promise.all(
			steps.map( ( [ flow_step_id, step ] ) => skipSeenItems( auth, flow_step_id, step ) )
		).then(
			() => true,
			() => false
		);
		const thread = await startThread( auth, id, channel );
		// Its new thread is saved last, so a move that stops before that does this one again.
		if ( readable && running.includes( session_id ) ) {
			await runAbility(
				auth,
				'datamachine/resume-flow',
				{ flow_id },
				z.object( { success: z.literal( true ) } )
			);
		}
		await runAbility(
			auth,
			'datamachine/update-flow-step',
			{
				flow_step_id: message.flow_step_id,
				flow_step_settings: { ...message.settings, session_id: thread },
			},
			z.object( { success: z.literal( true ) } )
		);
	}
}

// Its automations stay when the bot can't be removed, for the next try to turn on.
async function removeBot( auth: SiteAuth, agent_id: number ) {
	const automations = await listAutomations( auth, agent_id ).catch( () => [] );
	await runAbility(
		auth,
		'datamachine/delete-agent',
		{ agent_id, delete_files: true },
		z.unknown()
	);
	for ( const { pipeline_id } of automations ) {
		await runAbility( auth, 'datamachine/delete-pipeline', { pipeline_id }, z.unknown() ).catch(
			() => undefined
		);
	}
}

/**
 * Resolves once the bot has said hello on the site and its automations run there. When that fails,
 * the site is left without it. A bot that an interrupted move left there goes on from where it was.
 */
export async function moveBotToSite(
	auth: SiteAuth,
	bot: MovingBot,
	send: SendMessage
): Promise< void > {
	await turnOnBots( auth );
	const arrived = ( await listConversationAgents( auth ) ).some( ( { id } ) => id === bot.id );
	if ( arrived && ! bot.arriving ) {
		throw new RemoteSiteError(
			__( 'The site already has a bot with this name. Choose another site.' )
		);
	}
	const { bundle, ...automations } = await bot.export();
	const hasAutomations = automations.running.length + automations.paused.length > 0;
	if ( hasAutomations ) {
		await checkAutomationsRun( auth );
	}
	const settle = async ( agent_id: number ) => {
		const channel = await sayHello( auth, bot.id, send );
		if ( hasAutomations ) {
			await turnOnAutomations( auth, bot.id, agent_id, automations, channel );
		}
	};
	if ( arrived ) {
		const { agents } = await runAbility(
			auth,
			'datamachine/list-agents',
			{},
			z.object( {
				agents: z.array( z.object( { agent_id: z.number(), agent_slug: z.string() } ) ),
			} )
		);
		const agent = agents.find( ( { agent_slug } ) => agent_slug === bot.id );
		if ( ! agent ) {
			throw new Error( `The site doesn't list ${ bot.id }` );
		}
		return settle( agent.agent_id );
	}
	await bot.setArriving( true );
	const { agent_id } = await runAbility(
		auth,
		'datamachine/import-agent',
		{ bundle, slug: bot.id, on_conflict: 'error' },
		z.object( { success: z.literal( true ), agent_id: z.number() } )
	);
	try {
		await settle( agent_id );
	} catch ( error ) {
		await removeBot( auth, agent_id ).then(
			() => bot.setArriving( false ),
			() => undefined
		);
		throw error;
	}
}
