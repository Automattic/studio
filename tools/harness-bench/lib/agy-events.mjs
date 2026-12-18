// Maps Antigravity CLI `--output-format stream-json` events to Claude Code
// stream-json events. Checked against a real stream (agy, Dec 2026): each
// line is `{ "event": <name>, <name>: { ... } }`, with names `init`,
// `step_update` and `result`. A step has `step_index`, `step_type` (`user_input`,
// `agent_response`, `tool`) and `state` (`ACTIVE`, `DONE`). Agent responses
// stream text in `text_delta` and carry the model call's `usage` when DONE.
// Tool steps carry `tool_name` and `tool_info` (`parameters`, then `output`).
// The raw stream is kept in BENCH_RAW to check this.

// Flattens a real event (`{ event, [event]: payload }`) and the older flat
// shape (`{ type, ...payload }`) to `{ type, ...payload }`.
function normalize( raw ) {
	const type = raw.event ?? raw.type;
	const payload = raw[ type ];
	return payload && typeof payload === 'object' ? { ...raw, ...payload, type } : { ...raw, type };
}

function stepId( event, fallback ) {
	return String(
		event.step_index ?? event.step_id ?? event.stepId ?? event.id ?? event.tool_info?.id ?? fallback
	);
}

function stepText( event ) {
	const value = event.text ?? event.content ?? event.message ?? event.response;
	return typeof value === 'string' ? value : undefined;
}

const isDone = ( event ) => event.state === undefined || event.state === 'DONE';

export class AgyMapper {
	constructor( model ) {
		this.model = model;
		this.sessionId = undefined;
		this.modelReported = undefined;
		// Each DONE agent_response step is one model call.
		this.modelRequests = null;
		this.rawUsage = null;
		this.numTurns = null;
		this.status = null;
		this.result = null;
		this.textSeen = false;
		this.started = new Set();
		this.finished = new Set();
		this.responses = new Set();
		this.deltas = new Map();
		this.steps = 0;
		this.messageCount = 0;
	}

	assistant( content ) {
		this.messageCount += 1;
		return {
			type: 'assistant',
			session_id: this.sessionId,
			message: { id: `agy-msg-${ this.messageCount }`, model: this.model, content },
		};
	}

	handle( raw ) {
		const event = normalize( raw );
		const out = [];
		this.sessionId = event.conversation_id ?? event.conversationId ?? this.sessionId;
		this.modelReported = event.model ?? this.modelReported;
		if ( event.type === 'init' ) {
			out.push( {
				type: 'system',
				subtype: 'init',
				session_id: this.sessionId,
				model: this.model,
			} );
		} else if ( event.type === 'step_update' ) {
			this.steps += 1;
			const info = event.tool_info;
			const id = stepId( event, `agy-step-${ this.steps }` );
			if ( event.step_type === 'tool' || info ) {
				if ( ! this.started.has( id ) ) {
					this.started.add( id );
					out.push(
						this.assistant( [
							{
								type: 'tool_use',
								id,
								name: event.tool_name ?? info?.name ?? 'tool',
								input: info?.parameters ?? {},
							},
						] )
					);
				}
				const failed = info?.error !== undefined || event.state === 'ERROR';
				const done = failed || ( info && info.output !== undefined ) || event.state === 'DONE';
				if ( done && ! this.finished.has( id ) ) {
					this.finished.add( id );
					const output = info?.error ?? info?.output ?? event.error ?? '';
					out.push( {
						type: 'user',
						session_id: this.sessionId,
						message: {
							content: [
								{
									type: 'tool_result',
									tool_use_id: id,
									is_error: failed,
									content: typeof output === 'string' ? output : JSON.stringify( output ),
								},
							],
						},
					} );
				}
			} else if ( event.step_type === 'agent_response' || event.text_delta !== undefined ) {
				if ( typeof event.text_delta === 'string' ) {
					this.deltas.set( id, ( this.deltas.get( id ) ?? '' ) + event.text_delta );
				}
				if ( isDone( event ) && ! this.responses.has( id ) ) {
					this.responses.add( id );
					this.modelRequests = ( this.modelRequests ?? 0 ) + 1;
					const text = ( this.deltas.get( id ) ?? stepText( event ) ?? '' ).trim();
					if ( text ) {
						this.textSeen = true;
						out.push( this.assistant( [ { type: 'text', text } ] ) );
					}
				}
			} else if ( event.step_type !== 'user_input' ) {
				const text = stepText( event );
				if ( text ) {
					this.textSeen = true;
					out.push( this.assistant( [ { type: 'text', text } ] ) );
				}
			}
		} else if ( event.type === 'result' ) {
			this.result = event;
			this.status = event.status ?? null;
			this.rawUsage = event.usage ?? null;
			this.numTurns = event.num_turns ?? null;
			const text = stepText( event );
			if ( text && ! this.textSeen )
				out.push( this.assistant( [ { type: 'text', text: text.trim() } ] ) );
		}
		return out;
	}

	finish( exitCode ) {
		const ok = exitCode === 0 && ( this.status ?? 'SUCCESS' ) === 'SUCCESS';
		const u = this.rawUsage ?? {};
		const cached = u.cache_read_tokens ?? 0;
		return {
			type: 'result',
			subtype: ok ? 'success' : 'error_during_execution',
			is_error: ! ok,
			session_id: this.sessionId,
			num_turns: this.numTurns ?? 0,
			errors: ok
				? undefined
				: [ this.result?.error ?? `agy ended with ${ this.status ?? `exit code ${ exitCode }` }` ],
			// agy's input_tokens already leave out cache reads (a real stream:
			// step input 2,165 + cache read 11,070 = the 13.2k context), so they
			// stay as they are. Thinking tokens are billed as output.
			usage: {
				input_tokens: u.input_tokens ?? 0,
				output_tokens: ( u.output_tokens ?? 0 ) + ( u.thinking_tokens ?? 0 ),
				cache_read_input_tokens: cached,
				cache_creation_input_tokens: 0,
			},
		};
	}
}
