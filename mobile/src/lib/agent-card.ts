import { fetch } from 'expo/fetch';
import { z } from 'zod';
import { siteUrl } from './site-url';

const cardSchema = z.object( {
	protocolVersion: z.literal( '0.3.0' ),
	name: z.string().min( 1 ),
	description: z.string(),
	url: z.string(),
	preferredTransport: z.literal( 'JSONRPC' ).optional(),
	capabilities: z.object( { streaming: z.literal( true ) } ),
	iconUrl: z.string().optional(),
} );

export type AgentCard = z.infer< typeof cardSchema >;
export type SelfHostedSite = { origin: string; cardUrl: string; name: string; iconUrl?: string };

export async function discoverSite(
	input: string,
	signal?: AbortSignal
): Promise< { site: SelfHostedSite; card: AgentCard } > {
	const value = input.trim();
	const { origin } = siteUrl( value.includes( '://' ) ? value : `https://${ value }` );
	const cardUrl = `${ origin }/.well-known/agent-card.json`;
	const { card } = await getCard( { origin, cardUrl }, signal );
	return { site: { origin, cardUrl, name: card.name, iconUrl: card.iconUrl }, card };
}

export async function getCard(
	site: Pick< SelfHostedSite, 'origin' | 'cardUrl' >,
	signal?: AbortSignal
) {
	const cardUrl = siteUrl( site.cardUrl );
	if ( cardUrl.origin !== site.origin )
		throw new Error( 'The agent card must be on the site’s origin.' );
	const response = await fetch( cardUrl.href, {
		redirect: 'error',
		headers: { Accept: 'application/json' },
		signal,
	} );
	if ( ! response.ok )
		throw new Error( `Could not load the agent card (HTTP ${ response.status }).` );
	const result = cardSchema.safeParse( await response.json().catch( () => null ) );
	if ( ! result.success )
		throw new Error( 'This site does not advertise an A2A 0.3 streaming agent.' );
	const card = result.data;
	const endpoint = siteUrl( card.url );
	if ( endpoint.origin !== cardUrl.origin )
		throw new Error( 'The agent endpoint must be on the same origin as its card.' );
	let iconUrl: string | undefined;
	if ( card.iconUrl ) {
		try {
			iconUrl = siteUrl( card.iconUrl ).href;
		} catch {
			/* Ignore an invalid optional icon. */
		}
	}
	return { card: { ...card, url: endpoint.href, iconUrl } };
}
