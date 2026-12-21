import { attributeTranscript } from '@studio/agent/core/chat-transcript';
import { createConnectionStream } from '@studio/agent/core/models';
import type { StreamFn } from '@earendil-works/pi-agent-core';
import type { AiConnection } from '@studio/providers';

// The SDKs add `x-stainless-*` telemetry headers that the WordPress.com
// proxy's CORS policy rejects, so they are dropped.
const corsSafeFetch: typeof fetch = ( input, init ) => {
	const headers = new Headers( init?.headers ?? ( input instanceof Request ? input.headers : {} ) );
	for ( const name of [ ...headers.keys() ] ) {
		if ( name.startsWith( 'x-stainless' ) ) {
			headers.delete( name );
		}
	}
	return fetch( input, { ...init, headers } );
};

export function createStreamFn( ai: AiConnection, attributeAuthors = false ): StreamFn {
	// A connection with its own stream, as a site's agent over A2A has, sends its turns itself.
	if ( ai.stream ) {
		const stream = ai.stream;
		return attributeAuthors
			? ( model, context, options ) => stream( model, attributeTranscript( context ), options )
			: stream;
	}
	const stream = createConnectionStream( ai );
	return ( model, context, options ) =>
		stream( model, attributeAuthors ? attributeTranscript( context ) : context, {
			...options,
			apiKey: ai.apiKey,
			// Google's SDK refuses a custom fetch, and sends no telemetry headers.
			fetch: model.api === 'google-generative-ai' ? undefined : corsSafeFetch,
		} );
}
