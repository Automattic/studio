import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { createRpcRequest, type EndpointOptions } from './request';
import type { SiteConversationSend } from '../types';

const result = z.object( {
	contextId: z.string(),
	status: z.object( { state: z.string() } ),
	metadata: z
		.object( {
			queued: z.boolean().optional(),
			responders: z
				.array(
					z.object( {
						agent_slug: z.string(),
						status: z.string().optional(),
						reply: z.string().optional(),
					} )
				)
				.optional(),
		} )
		.optional(),
} );

export async function sendA2AConversationMessage(
	endpoint: EndpointOptions,
	contextId: string,
	input: SiteConversationSend
) {
	const response = await createRpcRequest( endpoint )(
		'message/send',
		{
			id: input.id,
			message: {
				kind: 'message',
				role: 'user',
				messageId: input.id,
				contextId,
				parts: [
					{ kind: 'text', text: input.text },
					...( input.images ?? [] ).map( ( image ) => ( {
						kind: 'file',
						file: { mimeType: image.mimeType, bytes: image.data },
					} ) ),
				],
				metadata: { mentions: input.mentions ?? [] },
			},
		},
		'application/json'
	);
	const frame = await response.json();
	const parsed = result.safeParse( frame?.result );
	if ( ! response.ok || ! parsed.success || frame?.error ) {
		throw new Error( __( 'The site could not send this message.' ) );
	}
	const { contextId: remoteId, status, metadata } = parsed.data;
	if ( [ 'failed', 'rejected', 'canceled' ].includes( status.state ) && ! metadata ) {
		throw new Error( __( 'The site could not send this message.' ) );
	}
	return {
		contextId: remoteId,
		queued: metadata?.queued === true,
		responders: metadata?.responders,
		pending:
			[ 'submitted', 'working' ].includes( status.state ) ||
			!! metadata?.responders?.some( ( responder ) =>
				[ 'queued', 'running' ].includes( responder.status ?? '' )
			),
	};
}
