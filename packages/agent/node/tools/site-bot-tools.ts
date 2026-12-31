import type { AgentTool } from '@earendil-works/pi-agent-core';
import type { SiteBot } from '@studio/agent/core/system-prompt';
import type { TSchema } from 'typebox';

// As much of a result as the model gets.
const MAX_RESULT = 50_000;

/** The tools a bot has on the chat's site. The site runs each, or refuses it. */
export function createSiteBotTools( {
	siteTools = [],
	runSiteTool,
}: SiteBot ): ( AgentTool< TSchema > & { ability?: string; exposure?: 'deferred' } )[] {
	return ! runSiteTool
		? []
		: siteTools.map(
				( { name, ability, label, description, parameters, readonly, deferred } ) => ( {
					name,
					ability,
					label,
					description,
					parameters: parameters as unknown as TSchema,
					annotations: { readOnlyHint: readonly },
					exposure: deferred ? 'deferred' : undefined,
					// A change can wait for an approval. Two at once would share an answer.
					executionMode: readonly ? undefined : 'sequential',
					execute: async ( _id, params, signal ) => {
						const text = JSON.stringify(
							await runSiteTool( name, params as Record< string, unknown >, signal )
						);
						return {
							content: [
								{
									type: 'text',
									text:
										text.length > MAX_RESULT
											? `${ text.slice( 0, MAX_RESULT ) }\n[The rest was left out: ask for less.]`
											: text,
								},
							],
							details: undefined,
						};
					},
				} )
		  );
}
