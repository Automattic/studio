import { Badge } from '@studio/ds';
import { getProvider, type ProviderId } from '@studio/providers';
import { __ } from '@wordpress/i18n';

export function ProviderBetaBadge( { provider }: { provider: ProviderId } ) {
	if ( ! getProvider( provider ).beta ) {
		return null;
	}
	return (
		<Badge size="xs" variant="muted">
			{ __( 'Beta' ) }
		</Badge>
	);
}
