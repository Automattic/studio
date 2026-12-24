import { pageJobs } from '@studio/agent/core/page-jobs';
import { AGENT_IDENTITY } from '@studio/agent/core/system-prompt';
import type { ToolContext } from '@studio/agent/core/tools/define-tool';
import type { Capabilities } from '@studio/designer';

const PAINT_ATTEMPTS = 2;
const PAINTED_AT_ONCE = 4;
const TOO_LONG =
	'An earlier answer to this was cut off: it was longer than one answer can be. Answer in full, at less than half that length.';

/** The pick of the agent's own model, in an app whose model no tool can call. */
export const THIS_AGENT = 'this-app';

/** What a painting tool's model calls and images came to. */
export interface DesignSpend {
	inputTokens: number;
	outputTokens: number;
	images: number;
}

/** What the designer works with, from the host: one-shot model calls, images, and a browser. */
export async function designerCapabilities(
	{ host, onProgress, signal, askAgent }: ToolContext,
	designWith?: string
): Promise< { caps: Capabilities; spend: DesignSpend } > {
	const picked = designWith === THIS_AGENT ? undefined : designWith;
	const byAgent = host.agentDesigns && ! picked;
	const complete = byAgent ? undefined : await host.completer?.( picked );
	const generate = await host.imageGenerator?.();
	if ( ! generate || ! ( complete || byAgent ) ) {
		throw new Error(
			'Painting a site needs a provider that generates images and a model that can see them. The user can connect one in the Settings of WordPress Studio, such as WordPress.com.'
		);
	}
	let painting = 0;
	const waiting: ( () => void )[] = [];
	const spend: DesignSpend = { inputTokens: 0, outputTokens: 0, images: 0 };
	return {
		spend,
		caps: {
			progress: ( message ) => onProgress( message ),
			signal,
			render: ( { html, views, fullPage, measure } ) =>
				pageJobs.renderDocument( { html, views, fullPage, measure } ),
			text: async ( question ) => {
				const { operation, instructions, messages } = question;
				if ( ! complete ) {
					if ( ! askAgent ) {
						throw new Error( `${ operation }: this step cannot ask the agent.` );
					}
					return askAgent( question );
				}
				try {
					const ask = async ( asked: typeof messages ) => {
						const answer = await complete( {
							system: [ AGENT_IDENTITY, instructions ],
							messages: asked,
							signal,
						} );
						spend.inputTokens += answer.usage.inputTokens;
						spend.outputTokens += answer.usage.outputTokens;
						return answer;
					};
					let answer = await ask( messages );
					if ( answer.cutOff ) {
						answer = await ask( [ ...messages, { role: 'user', content: TOO_LONG } ] );
					}
					if ( answer.cutOff ) {
						throw new Error( 'The model’s answer was longer than one call can carry, twice.' );
					}
					return answer.text;
				} catch ( error ) {
					const message = error instanceof Error ? error.message : String( error );
					throw new Error( `${ operation }: ${ message.slice( 0, 400 ) }` );
				}
			},
			paint: async ( { operation, ...request } ) => {
				if ( painting >= PAINTED_AT_ONCE ) {
					await new Promise< void >( ( resolve ) => waiting.push( resolve ) );
				} else {
					painting++;
				}
				try {
					let error = '';
					for ( let attempt = 0; attempt < PAINT_ATTEMPTS; attempt++ ) {
						signal?.throwIfAborted();
						const [ result ] = await generate( [ request ] );
						if ( result?.ok && result.bytes ) {
							spend.images++;
							return result.bytes;
						}
						error = result?.error ?? 'no image came back';
					}
					throw new Error( `Painting ${ operation } failed: ${ error }` );
				} finally {
					// The place goes to the next in line, or is given up.
					const next = waiting.shift();
					if ( next ) {
						next();
					} else {
						painting--;
					}
				}
			},
		},
	};
}
