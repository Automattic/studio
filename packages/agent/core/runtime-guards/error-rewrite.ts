import { createAssistantMessageEventStream } from '@earendil-works/pi-ai';
import { REFUSED_CREDENTIALS } from '@studio/agent/protocol/errors';
import type { AssistantMessageEventStream } from '@earendil-works/pi-ai';
import type { AiConnection } from '@studio/providers';

// Applies the connection's `rewriteError` to the stream's error event, before
// pi decides whether to retry it. A provider that refused the credentials is named on the message,
// where `getAgentEndFailure` reads it.
export function withErrorRewrite(
	source: AssistantMessageEventStream,
	rewrite: AiConnection[ 'rewriteError' ]
): AssistantMessageEventStream {
	if ( ! rewrite ) {
		return source;
	}
	const rewritten = createAssistantMessageEventStream();
	void ( async () => {
		for await ( const event of source ) {
			if ( event.type === 'error' ) {
				const rewrittenError = rewrite( event.error.errorMessage ?? '' );
				if ( typeof rewrittenError === 'object' ) {
					event.error.errorMessage = rewrittenError.message;
					event.error.diagnostics = [
						...( event.error.diagnostics ?? [] ),
						{
							type: REFUSED_CREDENTIALS,
							timestamp: Date.now(),
							details: { provider: rewrittenError.refusedBy },
						},
					];
				} else if ( rewrittenError !== undefined ) {
					event.error.errorMessage = rewrittenError;
				}
			}
			rewritten.push( event );
		}
		rewritten.end();
	} )();
	return rewritten;
}
