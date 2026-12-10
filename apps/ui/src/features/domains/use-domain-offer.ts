import { useConnector, type RemoteSiteConnection } from '@/data/core';
import { useSiteDomains } from '@/data/queries/use-domains';
import type { DomainSiteTarget } from './get-domain-dialog';
import type { SitesProviderId } from '@studio/providers';

/**
 * The site to offer a domain for: a WordPress.com production site still on the address it was
 * given, or a Pressable site, which gets its domain on its own. Null when there's nothing to offer.
 */
export function useDomainOffer(
	provider: SitesProviderId | undefined,
	remote: RemoteSiteConnection< SitesProviderId > | undefined,
	localSiteId: string,
	enabled: boolean
): DomainSiteTarget | null {
	const connector = useConnector();
	const site =
		connector.capabilities.domains && provider === 'wpcom' && remote && 'isPressable' in remote
			? remote
			: undefined;
	const needsDomains = !! site && ! site.isPressable && ! site.isStaging;
	const domains = useSiteDomains( site?.id, enabled && needsDomains );
	if ( ! site || ! enabled ) {
		return null;
	}
	if ( ! site.isPressable ) {
		if ( site.isStaging || ! domains.data?.length ) {
			return null;
		}
		if ( domains.data.some( ( domain ) => domain.kind !== 'address' ) ) {
			return null;
		}
	}
	return {
		remoteSiteId: site.id,
		hostname: site.url.replace( /^https?:\/\//, '' ).replace( /\/$/, '' ),
		hostedElsewhere: site.isPressable,
		localSiteId,
	};
}
