import { clientNamed } from '@studio/agent/core/clients';
import { validateReplyReference } from '@studio/agent/protocol/reply-reference';
import fs from 'fs/promises';
import { listAiSessions, loadAiSession } from '@studio/agent/node/sessions/store';
import { validateStudioChatFiles } from '@studio/agent/protocol/chat-files';
import { validateStudioChatImages } from '@studio/agent/protocol/chat-images';
import { resolveActiveSiteFromEntries } from '@studio/agent/protocol/sessions/active-site';
import { validateStudioVisualAnnotations } from '@studio/agent/protocol/visual-annotations';
import { holdChat, readAutomations } from '@studio/common/sites/organization-bots';
import { getSessionsDirectory } from '@studio/common/lib/well-known-paths';
import { __ } from '@wordpress/i18n';
import { JsonAdapter } from 'cli/ai/output-adapter';
import { AiChatUI } from 'cli/ai/ui';
import { runCommand as runAiCommand } from 'cli/commands/ai';
import { chooseSessionForAction } from 'cli/commands/ai/sessions/helpers';
import { disconnectFromDaemon } from 'cli/lib/daemon-client';
import { changeAutomations } from 'cli/lib/organization-home';
import { Logger, LoggerError } from 'cli/logger';
import { StudioArgv } from 'cli/types';
import type { StudioAiSessionInputPayload } from '@studio/agent/protocol/chat-images';
import type { AiOutputAdapter } from 'cli/ai/output-adapter';

async function readInputPayload( path: string ): Promise< StudioAiSessionInputPayload > {
	const parsed = JSON.parse( await fs.readFile( path, 'utf8' ) ) as StudioAiSessionInputPayload;
	if ( ! parsed || typeof parsed.prompt !== 'string' || ! parsed.prompt.trim() ) {
		throw new Error( __( 'Invalid AI session input payload.' ) );
	}
	const images = validateStudioChatImages( parsed.images );
	return {
		prompt: parsed.prompt,
		turnId: parsed.turnId,
		reply: validateReplyReference( parsed.reply ),
		displayMessage: parsed.displayMessage,
		images,
		files: validateStudioChatFiles( parsed.files ),
		visualAnnotations: validateStudioVisualAnnotations( parsed.visualAnnotations, images ),
	};
}

export async function runCommand(
	sessionIdOrPrefix?: string,
	options: {
		message?: string;
		displayMessage?: string;
		inputPayloadPath?: string;
		json?: boolean;
		client?: string;
		automation?: string;
	} = {}
): Promise< void > {
	const automation = ( options.automation ? await readAutomations() : [] ).find(
		( { id } ) => id === options.automation
	);
	if ( options.automation && ! automation ) {
		throw new LoggerError( __( 'That automation is no longer there.' ) );
	}

	let resolvedSessionIdOrPrefix = sessionIdOrPrefix?.trim();

	if ( ! resolvedSessionIdOrPrefix ) {
		const selectedSession = await chooseSessionForAction(
			__( 'Select a session to resume:' ),
			__( 'No code sessions found' )
		);
		if ( ! selectedSession ) {
			return;
		}

		resolvedSessionIdOrPrefix = selectedSession.id;
	}

	if ( resolvedSessionIdOrPrefix.toLowerCase() === 'latest' ) {
		const sessions = await listAiSessions( getSessionsDirectory() );
		if ( sessions.length === 0 ) {
			throw new Error( __( 'No code sessions found' ) );
		}

		resolvedSessionIdOrPrefix = sessions[ 0 ].id;
	}

	if (
		automation &&
		! ( await listAiSessions( getSessionsDirectory() ) ).some(
			( { id } ) => id === automation.chat
		)
	) {
		// Its chat was deleted, so it has nowhere to reply.
		await changeAutomations( { delete: automation.id } );
		await disconnectFromDaemon();
		return;
	}
	const session = await loadAiSession( getSessionsDirectory(), resolvedSessionIdOrPrefix );
	const adapter: AiOutputAdapter = options.json ? new JsonAdapter() : new AiChatUI();
	const inputPayload = options.inputPayloadPath
		? await readInputPayload( options.inputPayloadPath )
		: undefined;

	// JSON-mode resume has no replay loop (that only runs for AiChatUI), so the
	// active site would stay null and the agent would fall back to local tools
	// even if the session was flipped to live. Hydrate it explicitly from the
	// event log instead.
	const resolvedSite =
		adapter instanceof JsonAdapter ? resolveActiveSiteFromEntries( session.entries ) : undefined;

	const release = options.json ? await holdChat( session.summary.id ) : undefined;
	try {
		await runAiCommand( {
			adapter,
			resumeSession: session,
			initialMessage: automation?.message ?? inputPayload?.prompt ?? options.message,
			automation,
			initialTurnId: inputPayload?.turnId,
			initialReply: inputPayload?.reply,
			initialDisplayMessage: inputPayload?.displayMessage ?? options.displayMessage,
			initialImages: inputPayload?.images,
			initialFiles: inputPayload?.files,
			initialVisualAnnotations: inputPayload?.visualAnnotations,
			activeSite: resolvedSite,
			client: clientNamed( options.client ),
		} );
	} finally {
		await release?.();
	}
}

const logger = new Logger< string >();

export const registerCommand = ( yargs: StudioArgv ) => {
	return yargs.command( {
		command: 'resume [id] [message]',
		describe: __( 'Resume a code session (id, prefix, "latest", or picker)' ),
		builder: ( resumeYargs ) => {
			return resumeYargs
				.positional( 'id', {
					type: 'string',
					describe: __( 'Session id, id prefix, or "latest"' ),
				} )
				.positional( 'message', {
					type: 'string',
					describe: __( 'Message to send on resume (required with --json)' ),
				} )
				.option( 'json', {
					type: 'boolean',
					default: false,
					description: __( 'Output events as NDJSON to stdout (headless mode)' ),
				} )
				.option( 'display-message', {
					type: 'string',
					hidden: true,
					description: __( 'Message to persist and display in the session transcript' ),
				} )
				.option( 'input-payload', {
					type: 'string',
					hidden: true,
					description: __( 'Path to a JSON input payload for the session turn' ),
				} )
				.option( 'client', {
					type: 'string',
					hidden: true,
					description: __( 'The app the user writes from, such as studio' ),
				} )
				.option( 'automation', {
					type: 'string',
					hidden: true,
					description: __( 'The automation to run in its session, if it is due' ),
				} )
				.check( ( argv ) => {
					if ( argv.json && ! argv.message && ! argv.inputPayload && ! argv.automation ) {
						throw new Error( __( '--json requires a message argument' ) );
					}
					return true;
				} );
		},
		handler: async ( argv ) => {
			try {
				const typedArgv = argv as {
					id?: string;
					message?: string;
					displayMessage?: string;
					inputPayload?: string;
					json?: boolean;
					client?: string;
					automation?: string;
				};
				await runCommand( typedArgv.id, {
					message: typedArgv.message,
					displayMessage: typedArgv.displayMessage,
					inputPayloadPath: typedArgv.inputPayload,
					json: typedArgv.json,
					client: typedArgv.client,
					automation: typedArgv.automation,
				} );
			} catch ( error ) {
				if ( error instanceof LoggerError ) {
					logger.reportError( error );
				} else {
					const loggerError = new LoggerError( __( 'Failed to resume code session' ), error );
					logger.reportError( loggerError );
				}
			}
		},
	} );
};
