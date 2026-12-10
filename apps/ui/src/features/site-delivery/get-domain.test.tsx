import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it } from 'vitest';
import { pendingComposerDraftSlot } from '@/features/composer';
import { aiSettings, createFakeConnector, makeSite, TEST_USER } from '@/test/fake-connector';
import { renderWithProviders } from '@/test/render';
import { PublishButton } from './publish-button';
import type { ConnectorOverrides } from '@/test/in-memory-connector';

const site = makeSite( { id: 'domain-site', name: 'Lente Farm' } );
const live = {
	id: 42,
	localSiteId: site.id,
	name: 'Lente',
	url: 'https://lentefarm.wordpress.com',
	isStaging: false,
	isPressable: false,
	syncSupport: 'syncable' as const,
	launchStatus: 'launched',
	lastPushTimestamp: new Date().toISOString(),
	lastPullTimestamp: null,
};
const address = { domain: 'lentefarm.wordpress.com', kind: 'address' as const };
const suggestions = [
	{ domain: 'lentefarm.com', kinds: [ 'register' as const ], price: '€13', free: true },
	{
		domain: 'lentefarm.blog',
		kinds: [ 'register' as const ],
		price: '€2',
		renewalPrice: '€20',
	},
	{ domain: 'lente.farm', kinds: [ 'transfer' as const, 'connect' as const ] },
];
const checkoutUrl = 'https://wordpress.com/checkout/lentefarm.wordpress.com';

let sequence = 0;
beforeEach( () => {
	localStorage.clear();
	site.id = `domain-site-${ ++sequence }`;
	live.localSiteId = site.id;
} );

function setup( remote: Partial< typeof live > = {}, overrides: ConnectorOverrides = {} ) {
	const connected = { ...live, ...remote };
	const connector = createFakeConnector(
		{ sites: [ site ], user: TEST_USER },
		{
			capabilities: { domains: true },
			getAiSettings: async () => aiSettings( 'wpcom', [ 'wpcom' ] ),
			getRemoteSites: async ( provider ) => ( provider === 'wpcom' ? [ connected ] : [] ),
			listAccountSites: async ( provider ) => ( provider === 'wpcom' ? [ connected ] : [] ),
			getSiteDomains: async () => [ address ],
			searchDomains: async () => suggestions,
			addDomainToCart: async ( domain ) => ( {
				domain,
				kind: 'register',
				onItsOwn: connected.isPressable,
				checkoutUrl,
			} ),
			...overrides,
		}
	);
	return renderWithProviders( <PublishButton site={ site } />, { connector } );
}

// With one connected site, the panel opens on it.
async function openSite() {
	fireEvent.click( await screen.findByRole( 'button', { name: /^Publish…$/ } ) );
	await screen.findByRole( 'button', { name: 'Site actions' } );
}

it( 'finds a domain for a site on its free address and opens checkout', async () => {
	const { connector, user } = setup();
	await openSite();
	await user.click( await screen.findByRole( 'button', { name: 'Get a domain' } ) );

	const dialog = await screen.findByRole( 'dialog', { name: 'Get a domain' } );
	expect( within( dialog ).getByRole( 'searchbox', { name: 'Search domains' } ) ).toHaveValue(
		'Lente Farm'
	);
	const free = await within( dialog ).findByRole( 'radio', { name: /lentefarm\.com/ } );
	expect( free ).toHaveAccessibleName( 'lentefarm.com Free the first year with your plan' );
	expect( within( dialog ).getByRole( 'radio', { name: /lentefarm\.blog/ } ) ).toHaveAccessibleName(
		'lentefarm.blog €2 the first year, then €20 a year'
	);
	expect( within( dialog ).getByRole( 'radio', { name: /lente\.farm/ } ) ).toBeDisabled();
	expect( connector.searchDomains ).toHaveBeenCalledWith( 'Lente Farm', 42 );

	const checkout = within( dialog ).getByRole( 'button', { name: 'Continue to checkout' } );
	expect( checkout ).toHaveAttribute( 'aria-disabled', 'true' );
	await user.click( free );
	await user.click( checkout );

	expect(
		await within( dialog ).findByRole( 'heading', { name: 'Complete your purchase' } )
	).toBeVisible();
	expect( connector.addDomainToCart ).toHaveBeenCalledWith( 'lentefarm.com', 42 );
	expect( connector.openExternalUrl ).toHaveBeenCalledWith( checkoutUrl );
	expect(
		within( dialog ).queryByRole( 'button', { name: 'Continue in chat' } )
	).not.toBeInTheDocument();
} );

it( 'searches again from the field and keeps the dialog open when the cart fails', async () => {
	const { connector, user } = setup(
		{},
		{
			addDomainToCart: async () => {
				throw new Error( 'You are offline' );
			},
		}
	);
	await openSite();
	await user.click( await screen.findByRole( 'button', { name: 'Get a domain' } ) );
	const dialog = await screen.findByRole( 'dialog', { name: 'Get a domain' } );
	const search = within( dialog ).getByRole( 'searchbox', { name: 'Search domains' } );
	await user.clear( search );
	await user.type( search, 'farm stand{Enter}' );
	await waitFor( () =>
		expect( connector.searchDomains ).toHaveBeenLastCalledWith( 'farm stand', 42 )
	);

	await user.click( await within( dialog ).findByRole( 'radio', { name: /lentefarm\.com/ } ) );
	await user.click( within( dialog ).getByRole( 'button', { name: 'Continue to checkout' } ) );
	expect( await within( dialog ).findByRole( 'alert' ) ).toHaveTextContent( 'You are offline' );
	expect( connector.openExternalUrl ).not.toHaveBeenCalled();
} );

it.each( [
	[
		'a site with a domain of its own',
		{},
		[ address, { domain: 'lente.farm', kind: 'registration' } ],
		1,
	],
	[ 'a staging site', { isStaging: true }, [ address ], 0 ],
] as const )( 'offers no domain for %s', async ( _name, remote, domains, lookups ) => {
	const { connector } = setup( remote, { getSiteDomains: async () => [ ...domains ] } );
	await openSite();
	await waitFor( () => expect( connector.getSiteDomains ).toHaveBeenCalledTimes( lookups ) );
	expect( screen.queryByRole( 'button', { name: 'Get a domain' } ) ).not.toBeInTheDocument();
} );

it( 'offers no domain on a server that can’t sell one', async () => {
	const { connector } = setup( {}, { capabilities: { domains: false } } );
	await openSite();
	expect( screen.queryByRole( 'button', { name: 'Get a domain' } ) ).not.toBeInTheDocument();
	expect( connector.getSiteDomains ).not.toHaveBeenCalled();
} );

it( 'gets a Pressable site its domain on its own and continues in chat to point it', async () => {
	const { connector, history, user } = setup( {
		isPressable: true,
		url: 'https://lente.mystagingwebsite.com',
	} );
	await openSite();
	await user.click( await screen.findByRole( 'button', { name: 'Get a domain' } ) );
	const dialog = await screen.findByRole( 'dialog', { name: 'Get a domain' } );
	expect( dialog ).toHaveTextContent(
		'lente.mystagingwebsite.com isn’t hosted by WordPress.com, so the domain is bought on its own and then pointed at the site.'
	);
	expect( connector.getSiteDomains ).not.toHaveBeenCalled();

	await user.click( await within( dialog ).findByRole( 'radio', { name: /lentefarm\.blog/ } ) );
	await user.click( within( dialog ).getByRole( 'button', { name: 'Continue to checkout' } ) );
	await user.click( await within( dialog ).findByRole( 'button', { name: 'Continue in chat' } ) );

	expect( pendingComposerDraftSlot.getSnapshot() ).toEqual( {
		draftKey: `site:${ site.id }`,
		text: 'Point the domain lentefarm.blog at lente.mystagingwebsite.com.',
	} );
	await waitFor( () => expect( history.location.pathname ).toBe( `/sites/${ site.id }/new` ) );
	expect( dialog ).not.toBeInTheDocument();
} );
