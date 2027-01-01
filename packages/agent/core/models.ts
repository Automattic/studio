import { anthropicMessagesApi } from '@earendil-works/pi-ai/api/anthropic-messages.lazy';
import { googleGenerativeAIApi } from '@earendil-works/pi-ai/api/google-generative-ai.lazy';
import { openAICompletionsApi } from '@earendil-works/pi-ai/api/openai-completions.lazy';
import { openAIResponsesApi } from '@earendil-works/pi-ai/api/openai-responses.lazy';
import { contextOverflowStream, fitsContextWindow } from './runtime-guards/context-window';
import { withErrorRewrite } from './runtime-guards/error-rewrite';
import { withLeakedToolCallMarkupRemoved } from './runtime-guards/leaked-tool-call-markup';
import { stripStaleImagesFromContext } from './runtime-guards/strip-stale-images';
import type { Api, Model, SimpleStreamOptions, TranscriptContext } from '@earendil-works/pi-ai';
import type { AiConnection } from '@studio/providers';

// Each loads its provider's SDK only when one of its models runs.
const streamAnthropicMessages = anthropicMessagesApi().streamSimple;
const streamGoogleGenerativeAi = googleGenerativeAIApi().streamSimple;
const streamOpenAiCompletions = openAICompletionsApi().streamSimple;
const streamOpenAiResponses = openAIResponsesApi().streamSimple;

// pi's stock stream for the connection's API, with the connection's error
// rewrite, the leaked tool-call cleanup, and stale screenshots stripped, which
// would otherwise bloat requests past the provider's body limit. A connection
// whose window is exact never sends a request the window can't hold: the
// server may cut it without saying.
export function createConnectionStream( {
	requestModelId,
	rewriteError,
	exactContextWindow,
}: AiConnection ) {
	return ( model: Model< Api >, context: TranscriptContext, options?: SimpleStreamOptions ) => {
		const transcript = stripStaleImagesFromContext( context );
		if ( exactContextWindow && ! fitsContextWindow( model, transcript ) ) {
			return contextOverflowStream( model );
		}
		// Each API's stream function is narrower than `Model< Api >`; the model is
		// the one its API's function expects.
		const stream = (
			model.api === 'openai-completions'
				? streamOpenAiCompletions
				: model.api === 'anthropic-messages'
				? streamAnthropicMessages
				: model.api === 'google-generative-ai'
				? streamGoogleGenerativeAi
				: streamOpenAiResponses
		) as typeof streamOpenAiCompletions;
		// The model keeps its stable id for pi and the session history; only the
		// request names the provider's upstream alias.
		return withErrorRewrite(
			withLeakedToolCallMarkupRemoved(
				stream( model as Model< 'openai-completions' >, transcript, {
					...options,
					...( requestModelId
						? {
								onPayload: async ( params: unknown, payloadModel: Model< Api > ) => {
									const next = ( await options?.onPayload?.( params, payloadModel ) ) ?? params;
									return { ...( next as Record< string, unknown > ), model: requestModelId };
								},
						  }
						: {} ),
				} )
			),
			rewriteError
		);
	};
}
