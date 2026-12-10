import { act, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { createFakeConnector, makeSite } from '@/test/fake-connector';
import { renderApp } from '@/test/render';

it.each( [
	[ 'Switch to All files', 'all-files' ],
	[ 'Keep Site directory', 'site-directory' ],
] as const )(
	'only prompts sites without a saved choice and persists %s',
	async ( button, fileAccess ) => {
		const connector = createFakeConnector( {
			sites: [
				makeSite( { id: 'configured', name: 'Configured site', fileAccess: 'site-directory' } ),
				makeSite( { id: 'legacy', name: 'Legacy site' } ),
			],
		} );
		const { history, user } = renderApp( { connector, path: '/sites/configured' } );
		const notice = { name: 'This site can run faster with All files access' };
		await screen.findByRole( 'button', { name: 'Site menu' } );
		expect( screen.queryByRole( 'group', notice ) ).not.toBeInTheDocument();

		await act( async () => history.push( '/sites/legacy' ) );
		expect( await screen.findByRole( 'group', notice ) ).toBeVisible();
		expect( connector.updateSite ).not.toHaveBeenCalled();
		await user.click( screen.getByRole( 'button', { name: button } ) );

		expect( connector.updateSite ).toHaveBeenCalledWith(
			expect.objectContaining( { id: 'legacy', fileAccess } ),
			undefined
		);
		await waitFor( () => expect( screen.queryByRole( 'group', notice ) ).not.toBeInTheDocument() );
	}
);
