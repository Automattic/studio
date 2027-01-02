import { spawn, spawnSync } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { Readable, Writable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';
import {
	client,
	methods,
	ndJsonStream,
	PROTOCOL_VERSION,
	RequestError,
} from '@agentclientprotocol/sdk';
import { BOT_APP_NAMES, BOT_APP_RUNTIME, type BotAppId } from '@studio/common/lib/agent-apps';
import {
	botAppSignInMessage,
	checkBotApp,
	hasStudioAgentPlugin,
	locateBotApp,
} from '@studio/common/lib/connect-agent-app';
import { MCP_SERVER_NAME } from '@studio/common/lib/mcp-config';
import { getConfigDirectory, getOrganizationDirectory } from '@studio/common/lib/well-known-paths';
import { __, sprintf } from '@wordpress/i18n';
import type { AskUserHandler } from '@studio/agent/core/types';
import type {
	ContentBlock,
	McpServer,
	NewSessionRequest,
	SessionUpdate,
} from '@agentclientprotocol/sdk';

async function launchAppBot( app: BotAppId, signal: AbortSignal ) {
	const found = await locateBotApp( app );
	if ( ! found.cli ) throw new Error( found.issue );
	const issue = await checkBotApp( app, found.cli, found.env, signal );
	signal.throwIfAborted();
	if ( issue ) throw new Error( issue );
	const { adapter, executableEnv } = BOT_APP_RUNTIME[ app ];
	return {
		command: process.execPath,
		args: [
			path.join(
				import.meta.dirname,
				'agent-adapters',
				'node_modules',
				'@agentclientprotocol',
				adapter,
				'dist',
				'index.js'
			),
		],
		env: {
			...found.env,
			[ executableEnv ]: found.cli,
			...( app === 'codex' && {
				CODEX_CONFIG: JSON.stringify( {
					approval_policy: 'on-request',
					sandbox_mode: 'workspace-write',
					approvals_reviewer: 'user',
				} ),
			} ),
		},
	};
}

export async function appBotFolder( session: string, sitePath?: string ) {
	if ( sitePath ) return sitePath;
	const cwd = path.join( getOrganizationDirectory(), 'app-bot-chats', session );
	await mkdir( cwd, { recursive: true } );
	return cwd;
}

export async function appBotMcpServers( app: BotAppId ): Promise< McpServer[] > {
	return ( await hasStudioAgentPlugin( app ) )
		? []
		: [
				{
					name: MCP_SERVER_NAME,
					command: process.execPath,
					args: [ process.argv[ 1 ], 'mcp' ],
					env: [ { name: 'DEV_CONFIG_DIR', value: getConfigDirectory() } ],
				},
		  ];
}

interface AppBotTurn {
	app: BotAppId;
	cwd: string;
	mcpServers: McpServer[];
	sessionId?: string;
	prompt( resumed: boolean ): ContentBlock[];
	onUpdate( update: SessionUpdate ): void;
	askUser?: AskUserHandler;
	signal: AbortSignal;
}

/** A fresh process for each turn; only the app's session ID crosses turns. */
export async function runAppBotTurn( options: AppBotTurn, launch = launchAppBot ) {
	const { app, cwd, mcpServers, signal, askUser } = options;
	const { command, args, env } = await launch( app, signal );
	signal.throwIfAborted();
	const windows = process.platform === 'win32';
	const child = spawn( command, args, {
		cwd,
		env,
		detached: ! windows,
		windowsHide: true,
		stdio: [ 'pipe', 'pipe', 'ignore' ],
	} );
	const closed = new Promise< void >( ( resolve ) => child.once( 'close', () => resolve() ) );
	child.on( 'error', () => child.stdin.destroy() );
	child.stdin.on( 'error', () => {} );
	const kill = () => {
		if ( ! child.pid ) return;
		if ( windows ) {
			if ( child.exitCode === null ) {
				spawnSync( 'taskkill', [ '/F', '/T', '/PID', String( child.pid ) ], {
					windowsHide: true,
					timeout: 2_000,
					stdio: 'ignore',
				} );
				child.kill();
			}
		} else {
			try {
				process.kill( -child.pid, 'SIGKILL' );
			} catch {
				/* Already gone. */
			}
		}
	};
	let sessionId: string | undefined;
	let prompting = false;
	let permission = Promise.resolve();
	const connection = client()
		.onNotification( methods.client.session.update, ( { params } ) => {
			// session/load may replay the entire app transcript.
			if ( prompting && params.sessionId === sessionId && ! signal.aborted )
				options.onUpdate( params.update );
		} )
		.onRequest( methods.client.session.requestPermission, async ( { params } ) => {
			const cancelled = { outcome: { outcome: 'cancelled' as const } };
			const ask = async () => {
				if ( ! prompting || params.sessionId !== sessionId || signal.aborted ) return cancelled;
				const decline = params.options.find( ( option ) => option.kind === 'reject_once' );
				const question = params.toolCall.title || __( 'Allow this action?' );
				const answers =
					askUser &&
					( await askUser( [
						{
							question,
							options: params.options.map( ( option ) => ( {
								label: option.name,
								description: '',
							} ) ),
							multiSelect: false,
						},
					] ) );
				const matching = params.options.filter(
					( option ) => option.name === ( answers && answers[ question ] )
				);
				const selected = matching.length === 1 ? matching[ 0 ] : decline;
				return ! signal.aborted && selected
					? { outcome: { outcome: 'selected' as const, optionId: selected.optionId } }
					: cancelled;
			};
			const answer = permission.then( ask ).catch( () => cancelled );
			permission = answer.then( () => {} );
			return answer;
		} )
		.connect(
			ndJsonStream(
				Writable.toWeb( child.stdin ),
				Readable.toWeb( child.stdout ) as unknown as ReadableStream< Uint8Array >
			)
		);
	const agent = connection.agent;
	const disconnected = () => {
		connection.close();
		kill();
	};
	const stop = () => {
		if ( prompting && sessionId )
			void agent.notify( methods.agent.session.cancel, { sessionId } ).catch( () => {} );
		// The request observes the abort separately so the notification can flush.
	};
	process.once( 'disconnect', disconnected );
	process.once( 'exit', kill );
	signal.addEventListener( 'abort', stop, { once: true } );
	const signedOut = ( error: unknown ) =>
		error instanceof RequestError && error.code === RequestError.authRequired().code;
	try {
		const setup = {
			cancellationSignal: AbortSignal.any( [ signal, AbortSignal.timeout( 30_000 ) ] ),
			stopWaitingOnCancel: true,
		};
		const init = await agent.request(
			methods.agent.initialize,
			{ protocolVersion: PROTOCOL_VERSION },
			setup
		);
		if ( init.protocolVersion !== PROTOCOL_VERSION ) throw new Error();
		const sessionParams: NewSessionRequest = {
			cwd,
			mcpServers,
			...( app === 'claude-code' && {
				configOptions: [ { configId: 'mode', value: 'default' } ],
				_meta: { claudeCode: { options: { allowDangerouslySkipPermissions: false } } },
			} ),
		};
		if ( options.sessionId && init.agentCapabilities?.loadSession ) {
			try {
				await agent.request(
					methods.agent.session.load,
					{ ...sessionParams, sessionId: options.sessionId },
					setup
				);
				sessionId = options.sessionId;
			} catch ( error ) {
				if ( signedOut( error ) ) throw error;
				signal.throwIfAborted();
			}
		}
		const resumed = !! sessionId;
		sessionId ??= ( await agent.request( methods.agent.session.new, sessionParams, setup ) )
			.sessionId;
		prompting = true;
		const result = await agent.request(
			methods.agent.session.prompt,
			{ sessionId, prompt: options.prompt( resumed ) },
			{ cancellationSignal: signal, stopWaitingOnCancel: true }
		);
		signal.throwIfAborted();
		return { sessionId, cancelled: result.stopReason === 'cancelled' };
	} catch ( error ) {
		signal.throwIfAborted();
		if ( signedOut( error ) ) throw new Error( botAppSignInMessage( app ) );
		// Don't surface raw errors from the app, which may contain paths or account details.
		// translators: %s: Claude Code or Codex.
		throw new Error( sprintf( __( '%s couldn’t answer. Try again.' ), BOT_APP_NAMES[ app ] ) );
	} finally {
		// Give the cancellation notification a chance to reach the app before reaping it.
		if ( signal.aborted ) await Promise.race( [ closed, delay( 100 ) ] );
		kill();
		connection.close();
		await Promise.race( [ closed, delay( 1_000, undefined, { ref: false } ) ] );
		process.off( 'disconnect', disconnected );
		process.off( 'exit', kill );
		signal.removeEventListener( 'abort', stop );
	}
}
