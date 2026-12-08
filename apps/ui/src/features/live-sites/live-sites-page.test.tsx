import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { setLiveSitesEnabled } from '@/data/live-sites';
import { createFakeConnector } from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import type { SyncSite } from '@/data/core';

const bakery: SyncSite = {
	id: 7,
	localSiteId: '',
	name: 'Corner Bakery',
	url: 'https://bakery.example',
	isStaging: false,
	isPressable: false,
	syncSupport: 'syncable',
	lastPullTimestamp: null,
	lastPushTimestamp: null,
};

describe( 'the live sites page', () => {
	it( 'logs in to WordPress.com from the signed-out state and shows the site picker', async () => {
		setLiveSitesEnabled( true );
		const connector = createFakeConnector(
			{ user: null },
			{ listAccountSites: async () => [ bakery ] }
		);
		const { user } = renderApp( { connector, path: '/live-sites' } );

		await user.click( await screen.findByRole( 'button', { name: 'Log in' } ) );

		expect( connector.authenticate ).toHaveBeenCalled();
		expect( await screen.findByText( 'Corner Bakery' ) ).toBeVisible();
		expect( screen.queryByRole( 'button', { name: 'Log in' } ) ).not.toBeInTheDocument();
	} );
} );
