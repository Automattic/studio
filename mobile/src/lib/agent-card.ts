import { readAgentCard, UnsupportedAgentError } from '@studio/providers/a2a';
import { fetch } from 'expo/fetch';
import { siteUrl } from './site-url';
import type { AgentFetch } from '@studio/providers/a2a/request';

export type SelfHostedSite = { origin: string; cardUrl: string; name: string; iconUrl?: string };
export type AgentCard = {
	name: string;
	description?: string;
	url: string;
	streaming: boolean;
	iconUrl?: string;
};

// Streams replies, which React Native's own fetch doesn't.
export const streamingFetch = fetch as unknown as AgentFetch;

export async function discoverSite(
	input: string,
	signal?: AbortSignal
): Promise< { site: SelfHostedSite; card: AgentCard } > {
	const value = input.trim();
	const { origin } = siteUrl( value.includes( '://' ) ? value : `https://${ value }` );
	const cardUrl = `${ origin }/.well-known/agent-card.json`;
	const card = await getCard( { origin, cardUrl }, signal );
	return { site: { origin, cardUrl, name: card.name, iconUrl: card.iconUrl }, card };
}

export async function getCard(
	site: Pick< SelfHostedSite, 'origin' | 'cardUrl' >,
	signal?: AbortSignal
): Promise< AgentCard > {
	const cardUrl = siteUrl( site.cardUrl );
	if ( cardUrl.origin !== site.origin )
		throw new Error( 'The agent card must be on the site’s origin.' );
	const card = await readAgentCard( cardUrl, {
		fetch: streamingFetch,
		redirect: 'error',
		signal,
	} ).catch( ( error: unknown ) => {
		throw error instanceof UnsupportedAgentError
			? new Error( 'Update this site’s Agents API to use it here.' )
			: error;
	} );
	const endpoint = siteUrl( card.url );
	if ( endpoint.origin !== cardUrl.origin )
		throw new Error( 'The agent endpoint must be on the same origin as its card.' );
	let iconUrl: string | undefined;
	try {
		iconUrl = card.iconUrl && siteUrl( card.iconUrl ).href;
	} catch {
		// An invalid optional icon.
	}
	return {
		name: card.name,
		description: card.description,
		url: endpoint.href,
		streaming: card.capabilities.streaming ?? false,
		iconUrl,
	};
}
