import { streamSimple as streamAnthropicMessages } from '@earendil-works/pi-ai/api/anthropic-messages';
import { googleGenerativeAIApi } from '@earendil-works/pi-ai/api/google-generative-ai.lazy';
import { streamSimple as streamOpenAiCompletions } from '@earendil-works/pi-ai/api/openai-completions';
import { streamSimple as streamOpenAiResponses } from '@earendil-works/pi-ai/api/openai-responses';
import { contextOverflowStream, fitsContextWindow } from './runtime-guards/context-window';
import { dropStaleThinking } from './runtime-guards/drop-stale-thinking';
import { withErrorRewrite } from './runtime-guards/error-rewrite';
import { withLeakedToolCallMarkupRemoved } from './runtime-guards/leaked-tool-call-markup';
import { stripStaleImagesFromContext } from './runtime-guards/strip-stale-images';
import type { Api, Model, SimpleStreamOptions, TranscriptContext } from '@earendil-works/pi-ai';
import type { AiConnection } from '@studio/providers';

// Loads Google's SDK only when a Gemini model runs.
const streamGoogleGenerativeAi = googleGenerativeAIApi().streamSimple;

// pi's stock stream for the connection's API, with the connection's error
// rewrite, the leaked tool-call cleanup, and stale screenshots stripped, which
// would otherwise bloat requests past the provider's body limit. On the
// Messages API, thinking from before a rewritten history is dropped too. A connection
// whose window is exact never sends a request the window can't hold: the
// server may cut it without saying.
export function createConnectionStream( {
	requestModelId,
	rewriteError,
	exactContextWindow,
}: AiConnection ) {
	return ( model: Model< Api >, context: TranscriptContext, options?: SimpleStreamOptions ) => {
		const withoutStaleImages = stripStaleImagesFromContext( context );
		const transcript =
			model.api === 'anthropic-messages'
				? dropStaleThinking( withoutStaleImages, context.messages )
				: withoutStaleImages;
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
