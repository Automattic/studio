import { normalizeContext } from '@earendil-works/pi-ai';
import type { AiConnection, SiteConversationFile } from '@studio/providers';

// Sends one message to an agent and waits until the agent, and any other the site has answer it, is
// done. The replies are read from the site's conversation, which says who wrote each.
export async function sendToAgent( ai: AiConnection, text: string ) {
	const reply = await ai.stream!(
		ai.model,
		normalizeContext( { messages: [ { role: 'user', content: text, timestamp: Date.now() } ] } )
	).result();
	if ( reply.stopReason === 'error' ) {
		throw new Error( reply.errorMessage );
	}
	return ( reply as typeof reply & { files?: SiteConversationFile[] } ).files;
}
