import { parseSiteSetup, type LinkedSiteSetup } from '@studio/common/lib/site-setup-link';
import { createPendingSlot } from '@/lib/pending-slot';

export type { LinkedSiteSetup };

export const pendingSitePromptSlot = createPendingSlot< LinkedSiteSetup >();

export function consumeSiteSetupLink() {
	const url = new URL( window.location.href );
	const params = url.searchParams;
	if (
		url.pathname !== '/sites' ||
		params.get( 'addSite' ) !== 'create' ||
		params.getAll( 'addSite' ).length !== 1 ||
		! ( params.has( 'prompt' ) || params.has( 'name' ) )
	)
		return;
	params.delete( 'addSite' );
	const setup = parseSiteSetup( params );
	window.history.replaceState( window.history.state, '', '/sites?addSite=create' );
	if ( setup ) pendingSitePromptSlot.set( setup );
}
