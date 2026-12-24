import { screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { AppToasts } from '@/features/notifications';
import { createFakeConnector, makeSite } from '@/test/fake-connector';
import { renderWithProviders } from '@/test/render';

const httpsSite = makeSite( { id: 'shop', running: true, enableHttps: true } );

it( 'warns that the certificate is untrusted while an HTTPS site runs, until it is trusted', async () => {
	const connector = createFakeConnector( { sites: [ httpsSite ] } );
	let trusted = false;
	connector.isCertificateTrusted = vi.fn( async () => trusted );
	connector.trustCertificate = vi.fn( async () => {
		trusted = true;
	} );
	const { user } = renderWithProviders( <AppToasts />, { connector } );

	await screen.findByRole( 'dialog', { name: 'HTTPS certificate isn’t trusted' } );
	await user.click( screen.getByRole( 'button', { name: /certificate$/ } ) );

	await waitFor( () =>
		expect(
			screen.queryByRole( 'dialog', { name: 'HTTPS certificate isn’t trusted' } )
		).not.toBeInTheDocument()
	);
} );

it( 'leaves the certificate unchecked when no HTTPS site is running', async () => {
	const connector = createFakeConnector( { sites: [ { ...httpsSite, running: false } ] } );
	connector.isCertificateTrusted = vi.fn( async () => false );
	renderWithProviders( <AppToasts />, { connector } );

	await screen.findByRole( 'region', { name: 'Notifications' } );
	await waitFor( () => expect( connector.getSites ).toHaveBeenCalled() );
	expect( connector.isCertificateTrusted ).not.toHaveBeenCalled();
	expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();
} );
