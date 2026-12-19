import { act, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { createFakeConnector, makeSite } from '@/test/fake-connector';
import { renderApp } from '@/test/render';

const title = 'This site can run faster with All files access';

it.each( [
	[ 'Switch to All files', 'all-files' ],
	[ `Dismiss ${ title }`, 'site-directory' ],
] as const )(
	'only offers All files to sites without a saved choice, and %s saves %s',
	async ( button, fileAccess ) => {
		const connector = createFakeConnector( {
			sites: [
				makeSite( { id: 'configured', name: 'Configured site', fileAccess: 'site-directory' } ),
				makeSite( { id: 'legacy', name: 'Legacy site', fileAccess: undefined } ),
			],
		} );
		const { history, user } = renderApp( { connector, path: '/sites/configured' } );
		await screen.findByRole( 'button', { name: 'Site menu' } );
		expect( screen.queryByText( title ) ).not.toBeInTheDocument();

		// Leaving the site clears the notice without saving a choice.
		await act( async () => history.push( '/sites/legacy' ) );
		expect( await screen.findByText( title ) ).toBeVisible();
		expect(
			screen.getByText( 'All files lets PHP access any file on your system.' )
		).toBeVisible();
		await act( async () => history.push( '/sites/configured' ) );
		await waitFor( () => expect( screen.queryByText( title ) ).not.toBeInTheDocument() );
		await act( async () => history.push( '/sites/legacy' ) );
		expect( await screen.findByText( title ) ).toBeVisible();
		expect( connector.updateSite ).not.toHaveBeenCalled();
		await user.click( screen.getByRole( 'button', { name: button } ) );

		await waitFor( () =>
			expect( connector.updateSite ).toHaveBeenCalledWith(
				expect.objectContaining( { id: 'legacy', fileAccess } ),
				undefined
			)
		);
		await waitFor( () => expect( screen.queryByText( title ) ).not.toBeInTheDocument() );
	}
);
