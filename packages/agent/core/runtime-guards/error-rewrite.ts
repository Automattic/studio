import { createAssistantMessageEventStream } from '@earendil-works/pi-ai';
import { REFUSED_CREDENTIALS, REWRITTEN_ERROR } from '@studio/agent/protocol/errors';
import type { AssistantMessageEventStream } from '@earendil-works/pi-ai';
import type { AiConnection } from '@studio/providers';

// Applies the connection's `rewriteError` to the stream's error event, before
// pi decides whether to retry it. pi reads `errorMessage`, so a failure it can retry keeps the
// provider's error there. What people read instead, the original of a replaced error, and a provider
// that refused the credentials go in diagnostics, where `getAgentEndFailure` reads them.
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
				const raw = event.error.errorMessage ?? '';
				const rewrittenError = rewrite( raw );
				const addDiagnostic = ( type: string, details: Record< string, string > ) => {
					event.error.diagnostics = [
						...( event.error.diagnostics ?? [] ),
						{ type, timestamp: Date.now(), details },
					];
				};
				if ( typeof rewrittenError === 'object' && 'retryable' in rewrittenError ) {
					addDiagnostic( REWRITTEN_ERROR, { message: rewrittenError.message, raw } );
				} else if ( typeof rewrittenError === 'object' ) {
					event.error.errorMessage = rewrittenError.message;
					addDiagnostic( REFUSED_CREDENTIALS, { provider: rewrittenError.refusedBy } );
				} else if ( rewrittenError !== undefined ) {
					event.error.errorMessage = rewrittenError;
					addDiagnostic( REWRITTEN_ERROR, { raw } );
				}
			}
			rewritten.push( event );
		}
		rewritten.end();
	} )();
	return rewritten;
}
