#!/usr/bin/env node
/**
 * Scripted OpenAI-compatible model server for testing Studio Code turns in an agent's Studio.
 * Started by `.pipelines/bin/env.mjs llm up --agent <name>`.
 *
 * OpenAI endpoints:
 *   GET  /v1/models
 *   POST /v1/chat/completions  (streaming SSE and non-streaming JSON)
 *
 * Control endpoints:
 *   POST   /_next      Queue one reply object or an array of reply objects:
 *                        { text?, tool?, args?, tools?, delayMs?, error?: { status?, message? } }
 *   GET    /_next      Inspect queued replies.
 *   DELETE /_next      Clear queued replies.
 *   GET    /_requests  Inspect the last 50 /v1/chat/completions requests received.
 *   DELETE /_requests  Clear recorded requests.
 *
 * When the queue is empty, falls back to:
 *   - last message role === 'tool':  "Tool result: <first 400 chars>"
 *   - last message role === 'user' containing `call <tool> <json>`: calls that tool
 *   - otherwise: "Scripted reply."
 */

import http from 'node:http';

const port = Number( process.argv[ 2 ] || 0 );
if ( ! port ) {
	process.stderr.write( 'Usage: node scripted-llm.mjs <port>\n' );
	process.exit( 2 );
}

const MAX_REQUESTS = 50;
const queue = [];
const requests = [];

function log( message ) {
	process.stdout.write( `${ new Date().toISOString() } ${ message }\n` );
}

function sendJson( res, status, body ) {
	res.writeHead( status, { 'Content-Type': 'application/json' } );
	res.end( JSON.stringify( body ) );
}

function textOf( content ) {
	if ( typeof content === 'string' ) {
		return content;
	}
	if ( Array.isArray( content ) ) {
		return content
			.map( ( part ) => ( typeof part === 'string' ? part : part?.text ?? '' ) )
			.join( '\n' );
	}
	return '';
}

function resolveToolName( requested, available ) {
	if ( ! available.length ) {
		return requested;
	}
	return available.find( ( name ) => name === requested || name.endsWith( requested ) ) ?? requested;
}

function normalizeArgs( args ) {
	if ( typeof args === 'string' ) {
		return args;
	}
	return JSON.stringify( args ?? {} );
}

function normalizeCalls( item, available ) {
	if ( Array.isArray( item.tools ) && item.tools.length ) {
		return item.tools.map( ( call, index ) => ( {
			id: `call_${ Date.now() }_${ index }`,
			name: resolveToolName( call.name || call.tool, available ),
			args: normalizeArgs( call.args ?? call.arguments ),
		} ) );
	}
	if ( item.tool ) {
		return [
			{
				id: `call_${ Date.now() }_0`,
				name: resolveToolName( item.tool, available ),
				args: normalizeArgs( item.args ?? item.arguments ),
			},
		];
	}
	return [];
}

function fallback( body, available ) {
	const messages = body.messages ?? [];
	const last = messages[ messages.length - 1 ] ?? {};
	if ( last.role === 'tool' ) {
		return { text: `Tool result: ${ textOf( last.content ).slice( 0, 400 ) }` };
	}
	if ( last.role === 'user' ) {
		const match = /call ([a-zA-Z0-9_:-]+) (\{[\s\S]*\})/.exec( textOf( last.content ) );
		if ( match ) {
			const name = resolveToolName( match[ 1 ], available );
			return {
				calls: [
					{
						id: `call_${ Date.now() }_0`,
						name,
						args: match[ 2 ].split( '\n' )[ 0 ],
					},
				],
			};
		}
	}
	return { text: 'Scripted reply.' };
}

function decide( body ) {
	const available = ( body.tools ?? [] )
		.map( ( tool ) => tool?.function?.name )
		.filter( Boolean );
	if ( queue.length ) {
		const item = queue.shift();
		if ( item.error ) {
			return { error: item.error, delayMs: item.delayMs };
		}
		const calls = normalizeCalls( item, available );
		return {
			text: item.text ?? ( calls.length ? null : 'Scripted reply.' ),
			calls,
			delayMs: item.delayMs,
		};
	}
	return fallback( body, available );
}

function chunk( id, delta, finish ) {
	return `data: ${ JSON.stringify( {
		id,
		object: 'chat.completion.chunk',
		created: Math.floor( Date.now() / 1000 ),
		model: 'scripted',
		choices: [ { index: 0, delta, finish_reason: finish } ],
	} ) }\n\n`;
}

function sleep( ms ) {
	return new Promise( ( resolve ) => setTimeout( resolve, ms ) );
}

function readBody( req ) {
	return new Promise( ( resolve, reject ) => {
		let raw = '';
		req.on( 'data', ( data ) => ( raw += data ) );
		req.on( 'end', () => resolve( raw ) );
		req.on( 'error', reject );
	} );
}

const server = http.createServer( async ( req, res ) => {
	const url = ( req.url || '/' ).split( '?' )[ 0 ];
	try {
		if ( req.method === 'GET' && url === '/' ) {
			return sendJson( res, 200, { ok: true } );
		}
		if ( req.method === 'GET' && url === '/v1/models' ) {
			log( 'GET /v1/models' );
			return sendJson( res, 200, {
				object: 'list',
				data: [ { id: 'scripted', object: 'model' } ],
			} );
		}
		if ( url === '/_next' ) {
			if ( req.method === 'GET' ) {
				return sendJson( res, 200, { queue } );
			}
			if ( req.method === 'DELETE' ) {
				queue.length = 0;
				return sendJson( res, 200, { queued: 0 } );
			}
			if ( req.method === 'POST' ) {
				const raw = await readBody( req );
				const parsed = JSON.parse( raw || '{}' );
				const items = Array.isArray( parsed ) ? parsed : [ parsed ];
				for ( const item of items ) {
					if ( ! item || typeof item !== 'object' ) {
						return sendJson( res, 400, { error: 'Each queued item must be an object.' } );
					}
					queue.push( item );
				}
				log( `POST /_next queued=${ queue.length }` );
				return sendJson( res, 200, { queued: queue.length } );
			}
		}
		if ( url === '/_requests' ) {
			if ( req.method === 'GET' ) {
				return sendJson( res, 200, { requests } );
			}
			if ( req.method === 'DELETE' ) {
				requests.length = 0;
				return sendJson( res, 200, { cleared: true } );
			}
		}
		if ( req.method === 'POST' && url === '/v1/chat/completions' ) {
			const raw = await readBody( req );
			const body = JSON.parse( raw || '{}' );
			const answer = decide( body );
			const last = body.messages?.[ body.messages.length - 1 ];
			const toolNames = ( body.tools ?? [] ).map( ( t ) => t?.function?.name ).filter( Boolean );
			requests.push( {
				timestamp: new Date().toISOString(),
				model: body.model,
				stream: Boolean( body.stream ),
				messages: body.messages ?? [],
				tools: toolNames,
				answer,
			} );
			if ( requests.length > MAX_REQUESTS ) {
				requests.shift();
			}
			log(
				`POST /v1/chat/completions last=${ JSON.stringify( {
					role: last?.role,
					text: textOf( last?.content ).slice( -160 ),
				} ) } tools=${ toolNames.length } answer=${ JSON.stringify( answer ) }`
			);

			if ( answer.delayMs > 0 ) {
				await sleep( answer.delayMs );
			}
			if ( answer.error ) {
				const status = Number( answer.error.status ) || 500;
				const message = answer.error.message || 'Scripted error';
				return sendJson( res, status, { error: { message, type: 'scripted_error' } } );
			}

			const id = `chatcmpl-${ Date.now() }`;
			const calls = answer.calls ?? [];
			const toolCalls = calls.map( ( call ) => ( {
				id: call.id,
				type: 'function',
				function: { name: call.name, arguments: call.args },
			} ) );

			if ( ! body.stream ) {
				return sendJson( res, 200, {
					id,
					object: 'chat.completion',
					created: Math.floor( Date.now() / 1000 ),
					model: 'scripted',
					choices: [
						{
							index: 0,
							finish_reason: toolCalls.length ? 'tool_calls' : 'stop',
							message: {
								role: 'assistant',
								content: answer.text ?? null,
								...( toolCalls.length ? { tool_calls: toolCalls } : {} ),
							},
						},
					],
					usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
				} );
			}

			res.writeHead( 200, {
				'Content-Type': 'text/event-stream',
				'Cache-Control': 'no-cache',
				Connection: 'keep-alive',
			} );
			if ( answer.text ) {
				res.write( chunk( id, { role: 'assistant', content: answer.text }, null ) );
			}
			if ( toolCalls.length ) {
				for ( let i = 0; i < toolCalls.length; i++ ) {
					const call = toolCalls[ i ];
					res.write(
						chunk(
							id,
							{
								...( ! answer.text && i === 0 ? { role: 'assistant' } : {} ),
								tool_calls: [ { index: i, ...call } ],
							},
							null
						)
					);
				}
				res.write( chunk( id, {}, 'tool_calls' ) );
			} else {
				res.write( chunk( id, {}, 'stop' ) );
			}
			res.write(
				`data: ${ JSON.stringify( {
					id,
					object: 'chat.completion.chunk',
					created: Math.floor( Date.now() / 1000 ),
					model: 'scripted',
					choices: [],
					usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
				} ) }\n\n`
			);
			res.end( 'data: [DONE]\n\n' );
			return;
		}
		log( `${ req.method } ${ url } -> 404` );
		return sendJson( res, 404, { error: { message: 'Not found' } } );
	} catch ( error ) {
		log( `Error on ${ req.method } ${ url }: ${ error.message }` );
		return sendJson( res, 400, { error: { message: error.message } } );
	}
} );

server.listen( port, '127.0.0.1', () => log( `listening on http://127.0.0.1:${ port }` ) );
