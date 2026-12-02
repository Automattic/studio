import { Menu } from '@studio/ds';
import { PublishIcon } from '@studio/ds/icons';
import { __ } from '@wordpress/i18n';
import { useOpenHeaderPanel } from '@/data/use-open-header-panel';
import type { SiteDetails } from '@/data/core';

export function SitePublishMenu( { site }: { site: SiteDetails } ) {
	const openHeaderPanel = useOpenHeaderPanel();
	return (
		<Menu.Item
			onClick={ () => openHeaderPanel( { panel: 'publish', siteId: site.id, view: 'publish' } ) }
		>
			<PublishIcon />
			{ __( 'Publish' ) }
		</Menu.Item>
	);
}
