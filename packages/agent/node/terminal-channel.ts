import crypto from 'node:crypto';
import type { AgentTerminalMethod, AgentTerminals } from '@studio/common/lib/terminal/types';

/**
 * How the agent, a CLI child process, reaches the terminals of the app that forked it: a request
 * and its response over the Node IPC channel the run's events travel on. The app says it has
 * terminals with `AGENT_TERMINALS_ENV` at fork.
 */

export const AGENT_TERMINALS_ENV = 'STUDIO_AGENT_TERMINALS';

const METHODS: readonly AgentTerminalMethod[] = [
	'open',
	'run',
	'list',
	'sendKeys',
	'read',
	'wait',
	'stop',
];

interface TerminalRequest {
	type: 'terminal.request';
	id: string;
	method: AgentTerminalMethod;
	params: unknown;
}

type TerminalResponse = { type: 'terminal.response'; id: string } & (
	| { result: unknown }
	| { error: string }
);

export function isTerminalRequest( message: unknown ): message is TerminalRequest {
	const request = message as Partial< TerminalRequest > | null;
	return (
		typeof request === 'object' &&
		request?.type === 'terminal.request' &&
		typeof request.id === 'string' &&
		METHODS.includes( request.method as AgentTerminalMethod )
	);
}

// The app's side: runs a request and gives the response to send back. The first request loads the
// terminals.
export async function answerTerminalRequest(
	getTerminals: () => Promise< AgentTerminals >,
	request: TerminalRequest
): Promise< TerminalResponse > {
	try {
		const terminals = await getTerminals();
		const call = terminals[ request.method ] as ( params: unknown ) => Promise< unknown >;
		return { type: 'terminal.response', id: request.id, result: await call( request.params ) };
	} catch ( error ) {
		return {
			type: 'terminal.response',
			id: request.id,
			error: error instanceof Error ? error.message : String( error ),
		};
	}
}

// The agent's side: the app's terminals, when the app that forked this process has them.
export function connectAgentTerminals(
	channel: Pick< NodeJS.Process, 'send' | 'on' | 'off' | 'env' > = process
): AgentTerminals | undefined {
	if ( typeof channel.send !== 'function' || channel.env[ AGENT_TERMINALS_ENV ] !== '1' ) {
		return undefined;
	}
	const pending = new Map<
		string,
		{ resolve: ( result: unknown ) => void; reject: ( error: Error ) => void }
	>();
	const onMessage = ( message: unknown ) => {
		const response = message as Partial< TerminalResponse > | null;
		if ( typeof response !== 'object' || response?.type !== 'terminal.response' ) {
			return;
		}
		const call = pending.get( response.id ?? '' );
		if ( ! call ) {
			return;
		}
		pending.delete( response.id ?? '' );
		// Listening keeps the process alive, so only while a call waits.
		if ( ! pending.size ) {
			channel.off( 'message', onMessage );
		}
		if ( 'error' in response ) {
			call.reject( new Error( response.error ) );
		} else {
			call.resolve( ( response as { result: unknown } ).result );
		}
	};
	const request = ( method: AgentTerminalMethod, params: unknown ) =>
		new Promise< unknown >( ( resolve, reject ) => {
			const id = crypto.randomUUID();
			if ( ! pending.size ) {
				channel.on( 'message', onMessage );
			}
			pending.set( id, { resolve, reject } );
			channel.send?.( { type: 'terminal.request', id, method, params } satisfies TerminalRequest );
		} );
	return Object.fromEntries(
		METHODS.map( ( method ) => [ method, ( params: unknown ) => request( method, params ) ] )
	) as unknown as AgentTerminals;
}
