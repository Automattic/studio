import { setTimeout as delay } from 'node:timers/promises';
import { describe, expect, it, vi } from 'vitest';
import { runAppBotTurn } from '../app-bot';

// A second Node process speaks ACP v1 over real stdio. It deliberately stays
// alive after answering, like an adapter ready to handle another request.
const fakeAgent = `
const lines = require('node:readline').createInterface({ input: process.stdin });
const send = (message) => console.log(JSON.stringify({ jsonrpc: '2.0', ...message }));
let prompt;
const reply = (text) => {
  send({ method: 'session/update', params: { sessionId: prompt.params.sessionId,
    update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } });
  send({ id: prompt.id, result: { stopReason: 'end_turn' } });
};
lines.on('line', (line) => {
  const message = JSON.parse(line);
  const { id, method, params } = message;
  if (method === 'initialize') send({ id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } });
  if (method === 'session/new') {
    if (process.argv[1] === 'signed-out') send({ id, error: { code: -32000, message: 'Authentication required' } });
    else send({ id, result: { sessionId: 'original' } });
  }
  if (method === 'session/load') {
    if (params.sessionId === 'original') send({ id, result: {} });
    else send({ id, error: { code: -32602, message: 'Missing session' } });
  }
  if (method === 'session/prompt') {
    prompt = message;
    if (process.argv[1] === 'permission') send({ id: 'permission', method: 'session/request_permission', params: {
      sessionId: params.sessionId, toolCall: { toolCallId: 'change', title: 'Save changes?' }, options: [
        { optionId: 'yes', name: 'Allow', kind: 'allow_once' },
        { optionId: 'no', name: 'Decline', kind: 'reject_once' }
      ] } });
    else if (process.argv[1] === 'stop') {
      send({ method: 'session/update', params: { sessionId: params.sessionId,
        update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: String(process.pid) } } } });
    } else reply(params.prompt[0].text);
  }
  if (id === 'permission') reply(message.result.outcome.optionId ?? 'cancelled');
});
`;

function turn( scenario = '', options: Partial< Parameters< typeof runAppBotTurn >[ 0 ] > = {} ) {
	const updates = vi.fn();
	return {
		updates,
		result: runAppBotTurn(
			{
				app: 'claude-code',
				cwd: process.cwd(),
				mcpServers: [],
				signal: new AbortController().signal,
				prompt: ( resumed ) => [ { type: 'text', text: resumed ? 'resumed' : 'new' } ],
				onUpdate: updates,
				...options,
			},
			async () => ( {
				command: process.execPath,
				args: [ '-e', fakeAgent, '--', scenario ],
				env: process.env,
			} )
		),
	};
}

const text = ( value: string ) =>
	expect.objectContaining( { content: { type: 'text', text: value } } );

describe( 'Installed app bot', () => {
	it( 'replies, resumes from the saved session ID, and starts over if that ID is gone', async () => {
		const first = turn();
		const { sessionId } = await first.result;
		expect( first.updates ).toHaveBeenCalledWith( text( 'new' ) );
		const next = turn( '', { sessionId } );
		await next.result;
		expect( next.updates ).toHaveBeenCalledWith( text( 'resumed' ) );
		const missing = turn( '', { sessionId: 'gone' } );
		await missing.result;
		expect( missing.updates ).toHaveBeenCalledWith( text( 'new' ) );
	} );

	it( 'waits for the person, passes back their decline, and declines when unattended', async () => {
		let decide!: ( answers: Record< string, string > ) => void;
		const askUser = vi.fn(
			() =>
				new Promise< Record< string, string > >( ( resolve ) => {
					decide = resolve;
				} )
		);
		const running = turn( 'permission', { askUser } );
		await vi.waitFor( () =>
			expect( askUser ).toHaveBeenCalledWith( [
				{
					question: 'Save changes?',
					multiSelect: false,
					options: [
						{ label: 'Allow', description: '' },
						{ label: 'Decline', description: '' },
					],
				},
			] )
		);
		expect( running.updates ).not.toHaveBeenCalled();
		decide( { 'Save changes?': 'Decline' } );
		await running.result;
		expect( running.updates ).toHaveBeenCalledWith( text( 'no' ) );
		const unattended = turn( 'permission' );
		await unattended.result;
		expect( unattended.updates ).toHaveBeenCalledWith( text( 'no' ) );
	} );

	it( 'reaps the process on Stop, even if it ignores cancellation', async () => {
		const stop = new AbortController();
		let pid = 0;
		const running = turn( 'stop', {
			signal: stop.signal,
			onUpdate( update ) {
				if ( update.sessionUpdate === 'agent_message_chunk' && update.content.type === 'text' ) {
					pid = Number( update.content.text );
					stop.abort();
				}
			},
		} );
		await expect( running.result ).rejects.toMatchObject( { name: 'AbortError' } );
		expect( pid ).toBeGreaterThan( 0 );
		await delay( 10 );
		expect( () => process.kill( pid, 0 ) ).toThrow( /ESRCH/ );
	} );

	it( 'tells the person to sign in to the app, without offering a sign-in', async () => {
		await expect( turn( 'signed-out' ).result ).rejects.toThrow(
			'Sign in to Claude Code, then try again.'
		);
	} );
} );
