import { parseDesignMd, themeJsonFromDesign } from '@studio/design-md';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { createFakeConnector } from '@/test/fake-connector';
import { renderWithProviders } from '@/test/render';
import { DesignSystemView } from './index';

it( 'describes an unsupported theme without claiming the site has no design', async () => {
	renderWithProviders( <DesignSystemView siteId="one" siteDesign={ null } onRetry={ vi.fn() } /> );
	expect(
		await screen.findByText( 'No design system is available for this theme.' )
	).toBeVisible();
	expect( screen.getByText( 'Design systems are available for block themes.' ) ).toBeVisible();
	expect( screen.queryByText( /DESIGN.md/ ) ).not.toBeInTheDocument();
} );

it( 'shows a retry message when WordPress could not be read', async () => {
	const onRetry = vi.fn();
	renderWithProviders(
		<DesignSystemView
			siteId="one"
			siteDesign={ null }
			error={ new Error( 'Offline' ) }
			onRetry={ onRetry }
		/>
	);
	expect( await screen.findByRole( 'alert' ) ).toHaveTextContent( 'Design system could not load.' );
	expect(
		screen.queryByText( 'No design system is available for this theme.' )
	).not.toBeInTheDocument();
	fireEvent.click( screen.getByRole( 'button', { name: 'Try again' } ) );
	expect( onRetry ).toHaveBeenCalledOnce();
} );

it( 'offers another read when the theme design is invalid', async () => {
	const onRetry = vi.fn();
	renderWithProviders(
		<DesignSystemView
			siteId="one"
			siteDesign={ { design: null, themeJson: {} } }
			onRetry={ onRetry }
		/>
	);
	expect( await screen.findByRole( 'alert' ) ).toHaveTextContent( 'Design system could not load.' );
	fireEvent.click( screen.getByRole( 'button', { name: 'Try again' } ) );
	expect( onRetry ).toHaveBeenCalledOnce();
} );

it( 'says where the site’s styles differ from DESIGN.md and lets the user pick which value to keep', async () => {
	const design =
		'---\ncolors:\n  primary: "#c2552b"\n  background: "#fbf6ee"\ntypography:\n  body:\n    fontFamily: Inter\n---\n';
	const connector = createFakeConnector();
	renderWithProviders(
		<DesignSystemView
			siteId="one"
			siteDesign={ {
				design,
				themeJson: themeJsonFromDesign( parseDesignMd( design ), {} )!.themeJson,
				savedStyles: { styles: { color: { background: '#f0e6d2' } } },
			} }
			onRetry={ vi.fn() }
		/>,
		{ connector }
	);

	const banner = await screen.findByRole( 'status' );
	expect( banner ).toHaveTextContent( 'The site’s styles differ from DESIGN.md' );
	expect( banner ).toHaveTextContent( 'Background color. Saved in the Site Editor.' );
	expect( screen.queryByText( '#f0e6d2' ) ).not.toBeInTheDocument();

	fireEvent.click( screen.getByRole( 'button', { name: 'Review differences' } ) );
	const dialog = await screen.findByRole( 'dialog', { name: 'Settle 1 difference' } );
	expect( within( dialog ).getByRole( 'radio', { name: 'Site: #f0e6d2' } ) ).toBeChecked();

	fireEvent.click( within( dialog ).getByRole( 'radio', { name: 'DESIGN.md: #fbf6ee' } ) );
	fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Apply' } ) );
	await waitFor( () =>
		expect( connector.fixSiteDesignDrift ).toHaveBeenCalledWith( 'one', [
			{ kind: 'style-color', slug: 'background', to: 'theme' },
		] )
	);
} );
