// Maps `codex exec --json` events to Claude Code stream-json events.
// Codex events: thread.started, turn.started, turn.completed (usage),
// turn.failed, item.started / item.updated / item.completed, error.

const TOOL_ITEMS = new Set( [ 'command_execution', 'file_change', 'mcp_tool_call', 'web_search' ] );

function toolName( item ) {
	switch ( item.type ) {
		case 'command_execution':
			return 'shell';
		case 'file_change':
			return 'apply_patch';
		case 'mcp_tool_call':
			return `mcp__${ item.server ?? 'unknown' }__${ item.tool ?? 'unknown' }`;
		default:
			return item.type;
	}
}

function toolInput( item ) {
	switch ( item.type ) {
		case 'command_execution':
			return { command: item.command };
		case 'file_change':
			return { changes: item.changes };
		case 'mcp_tool_call':
			return item.arguments ?? {};
		case 'web_search':
			return { query: item.query };
		default:
			return {};
	}
}

function toolOutput( item ) {
	if ( typeof item.aggregated_output === 'string' ) return item.aggregated_output;
	const content = item.result?.content;
	if ( Array.isArray( content ) ) return content.map( ( part ) => part.text ?? '' ).join( '\n' );
	if ( item.error?.message ) return item.error.message;
	if ( item.changes ) return JSON.stringify( item.changes );
	return '';
}

function toolFailed( item ) {
	if ( item.status === 'failed' || item.status === 'declined' ) return true;
	if ( typeof item.exit_code === 'number' && item.exit_code !== 0 ) return true;
	return Boolean( item.error );
}

export class CodexMapper {
	constructor( model ) {
		this.model = model;
		this.sessionId = undefined;
		this.modelReported = undefined;
		// Codex does not report how many model requests a turn made.
		this.modelRequests = null;
		this.rawUsage = { input: 0, cachedInput: 0, output: 0, reasoningOutput: 0, turns: 0 };
		this.started = new Set();
		this.errors = [];
		this.failed = false;
		this.messageCount = 0;
	}

	assistant( content ) {
		this.messageCount += 1;
		return {
			type: 'assistant',
			session_id: this.sessionId,
			message: { id: `codex-msg-${ this.messageCount }`, model: this.model, content },
		};
	}

	toolUse( item ) {
		this.started.add( item.id );
		return this.assistant( [
			{ type: 'tool_use', id: item.id, name: toolName( item ), input: toolInput( item ) },
		] );
	}

	handle( event ) {
		const out = [];
		const item = event.item;
		switch ( event.type ) {
			case 'thread.started':
				this.sessionId = event.thread_id;
				out.push( {
					type: 'system',
					subtype: 'init',
					session_id: this.sessionId,
					model: this.model,
				} );
				break;
			case 'item.started':
				if ( item && TOOL_ITEMS.has( item.type ) && ! this.started.has( item.id ) ) {
					out.push( this.toolUse( item ) );
				}
				break;
			case 'item.completed':
				if ( ! item ) break;
				if ( item.type === 'agent_message' && item.text ) {
					out.push( this.assistant( [ { type: 'text', text: item.text } ] ) );
				} else if ( TOOL_ITEMS.has( item.type ) ) {
					if ( ! this.started.has( item.id ) ) out.push( this.toolUse( item ) );
					out.push( {
						type: 'user',
						session_id: this.sessionId,
						message: {
							content: [
								{
									type: 'tool_result',
									tool_use_id: item.id,
									is_error: toolFailed( item ),
									content: toolOutput( item ),
								},
							],
						},
					} );
				} else if ( item.type === 'error' && item.message ) {
					this.errors.push( item.message );
				}
				break;
			case 'turn.completed': {
				const usage = event.usage ?? {};
				this.rawUsage.input += usage.input_tokens ?? 0;
				this.rawUsage.cachedInput += usage.cached_input_tokens ?? 0;
				this.rawUsage.output += usage.output_tokens ?? 0;
				this.rawUsage.reasoningOutput += usage.reasoning_output_tokens ?? 0;
				this.rawUsage.turns += 1;
				break;
			}
			case 'turn.failed':
				this.failed = true;
				if ( event.error?.message ) this.errors.push( event.error.message );
				break;
			case 'error':
				if ( event.message ) this.errors.push( event.message );
				break;
		}
		return out;
	}

	finish( exitCode ) {
		const ok = exitCode === 0 && ! this.failed;
		const u = this.rawUsage;
		return {
			type: 'result',
			subtype: ok ? 'success' : 'error_during_execution',
			is_error: ! ok,
			session_id: this.sessionId,
			num_turns: 0,
			errors: ok
				? undefined
				: this.errors.length
				? this.errors
				: [ `codex exited with ${ exitCode }` ],
			// OpenAI counts cached tokens inside input_tokens; Claude Code does not.
			// output_tokens already includes reasoning tokens.
			usage: {
				input_tokens: Math.max( 0, u.input - u.cachedInput ),
				output_tokens: u.output,
				cache_read_input_tokens: u.cachedInput,
				cache_creation_input_tokens: 0,
			},
		};
	}
}
