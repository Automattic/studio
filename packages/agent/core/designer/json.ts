import type { CompletionMessage } from '@studio/agent/core/completion';
import type { Capabilities } from './types';

/** The first JSON object in a reply, fenced or bare. */
function jsonOf( text: string ): unknown {
	const fenced = /```(?:json)?\s*\n([\s\S]*?)```/u.exec( text )?.[ 1 ];
	const source = fenced ?? text;
	const start = source.indexOf( '{' );
	const end = source.lastIndexOf( '}' );
	if ( start === -1 || end <= start ) {
		throw new Error( 'The answer held no JSON object.' );
	}
	return JSON.parse( source.slice( start, end + 1 ) );
}

/** A call whose answer is JSON, asked once more with what was wrong when it isn't, or `check` throws. */
export async function askJson< T >(
	caps: Capabilities,
	call: { operation: string; instructions: string; messages: CompletionMessage[] },
	check: ( value: unknown ) => T
): Promise< T > {
	const first = await caps.text( { ...call, signal: caps.signal } );
	try {
		return check( jsonOf( first ) );
	} catch ( error ) {
		const again = await caps.text( {
			...call,
			operation: `${ call.operation }:retry`,
			signal: caps.signal,
			messages: [
				...call.messages,
				{ role: 'assistant', content: first },
				{
					role: 'user',
					content: `Your previous response was rejected: ${
						error instanceof Error ? error.message : String( error )
					}\nReturn the complete JSON again with every value in the required type.`,
				},
			],
		} );
		return check( jsonOf( again ) );
	}
}

export const strings = ( value: unknown ): string[] =>
	Array.isArray( value )
		? value.filter( ( item ): item is string => typeof item === 'string' )
		: [];
