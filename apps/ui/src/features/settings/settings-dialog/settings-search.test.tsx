import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeConnector, makeSite, TEST_USER } from '@/test/fake-connector';
import { renderApp } from '@/test/render';

async function renderSearch( section = 'keyboard', signedIn = true ) {
	const view = renderApp( {
		connector: createFakeConnector( {
			sites: [ makeSite( { id: 'one' } ) ],
			user: signedIn ? TEST_USER : null,
		} ),
		path: `/sites/one?settings=${ section }`,
	} );
	const site = await screen.findByRole( 'tab', { name: 'Site' } );
	await waitFor( () => expect( site ).not.toHaveAttribute( 'aria-disabled', 'true' ) );
	const input = screen.getByRole( 'textbox', { name: 'Search settings' } );
	const matches = () =>
		within( screen.getByRole( 'tablist', { name: 'Matching settings' } ) ).getAllByRole( 'tab' );
	const section_ = () => new URLSearchParams( view.history.location.search ).get( 'settings' );
	return { ...view, input, matches, section: section_ };
}

const row = ( id: string ) => document.querySelector( `[data-setting-id="${ id }"]` );

describe( 'Settings search', () => {
	it.each( [ 'click', 'Enter' ] )(
		'keeps the query and matches after selecting by %s',
		async ( method ) => {
			const { input, matches, section } = await renderSearch();
			fireEvent.change( input, { target: { value: 'reset' } } );
			const found = matches();
			if ( method === 'click' ) {
				fireEvent.click( found[ 0 ] );
			} else {
				fireEvent.keyDown( input, { key: 'Enter' } );
			}
			await waitFor( () => expect( section() ).toBe( 'general' ) );
			await waitFor( () =>
				expect( row( 'reset-interface' ) ).toHaveAttribute( 'data-settings-match' )
			);
			expect( input ).toHaveValue( 'reset' );
			expect( matches().map( ( tab ) => tab.textContent ) ).toEqual(
				found.map( ( tab ) => tab.textContent )
			);
			fireEvent.click( screen.getByRole( 'tab', { name: 'Reset appearance' } ) );
			await waitFor( () => expect( section() ).toBe( 'appearance' ) );
			expect( input ).toHaveValue( 'reset' );
			fireEvent.click( screen.getByRole( 'button', { name: 'Clear search' } ) );
			expect( input ).toHaveValue( '' );
			expect( screen.getByRole( 'tab', { name: 'General' } ) ).toBeVisible();
		}
	);

	it.each( [ 'AI providers', 'Pinned', 'Pinned models', 'Effort' ] )(
		'opens Models from the search term %s',
		async ( query ) => {
			const { input, section } = await renderSearch();
			fireEvent.change( input, { target: { value: query } } );
			fireEvent.click( screen.getByRole( 'tab', { name: 'Models' } ) );
			await waitFor( () => expect( section() ).toBe( 'providers' ) );
			const group = await screen.findByRole( 'group', { name: 'Available model providers' } );
			expect( group ).not.toHaveAttribute( 'data-settings-match' );
			expect( group ).not.toHaveAttribute( 'tabindex' );
		}
	);

	it( 'opens the category containing each provider search result', async () => {
		const { input, section } = await renderSearch();
		for ( const [ title, tab, id ] of [
			[ 'Default hosting provider', 'hosting', 'default-hosting-provider' ],
			[ 'Image generation provider', 'providers', 'default-image-provider' ],
		] ) {
			fireEvent.change( input, { target: { value: title } } );
			fireEvent.click( await screen.findByRole( 'tab', { name: title } ) );
			await waitFor( () => expect( section() ).toBe( tab ) );
			await waitFor( () => expect( row( id ) ).toHaveAttribute( 'data-settings-match' ) );
		}
	} );

	it( 'omits model defaults from search when there are no models', async () => {
		const { input } = await renderSearch( 'providers', false );
		await screen.findByRole( 'group', { name: 'Available model providers' } );
		for ( const title of [ 'Chat provider', 'Image generation provider' ] ) {
			fireEvent.change( input, { target: { value: title } } );
			expect( screen.queryByRole( 'tab', { name: title } ) ).not.toBeInTheDocument();
		}
	} );

	it( 'highlights the whole field without moving focus and restarts when selected again', async () => {
		const { input, unmount } = await renderSearch();
		input.focus();
		fireEvent.change( input, { target: { value: 'theme' } } );
		fireEvent.keyDown( input, { key: 'Enter' } );
		await waitFor( () => expect( row( 'theme' ) ).toHaveAttribute( 'data-settings-match' ) );
		const field = row( 'theme' )!;
		expect( input ).toHaveFocus();
		expect( within( field as HTMLElement ).getByText( 'Interface theme' ) ).not.toHaveAttribute(
			'data-settings-match'
		);
		await waitFor( () => expect( field ).not.toHaveAttribute( 'data-settings-match' ), {
			timeout: 4000,
		} );
		expect( input ).toHaveFocus();
		fireEvent.click( screen.getByRole( 'tab', { name: 'Interface theme' } ) );
		await waitFor( () => expect( field ).toHaveAttribute( 'data-settings-match' ) );
		unmount();
		expect( field ).not.toHaveAttribute( 'data-settings-match' );
	} );

	it.each( [
		[ 'keyboard', 'wapuu' ],
		[ 'keyboard', 'free WordPress.com account' ],
		[ 'keyboard', 'Log out' ],
		[ 'development', 'WordPress credentials' ],
		[ 'development', 'AGENTS.md' ],
		[ 'development', 'CLAUDE.md' ],
		[ 'development', 'STUDIO.md' ],
	] )( 'excludes the %s section or group title %s', async ( start, query ) => {
		const { input, section } = await renderSearch( start );
		fireEvent.change( input, { target: { value: query } } );
		expect(
			screen.queryByRole( 'tablist', { name: 'Matching settings' } )
		).not.toBeInTheDocument();
		expect( screen.getByText( 'No settings found.' ) ).toHaveAttribute( 'role', 'status' );
		fireEvent.keyDown( input, { key: 'Enter' } );
		expect( section() ).toBe( start );
	} );

	it( 'finds the WordPress.com account in General settings', async () => {
		const { input, section } = await renderSearch();
		fireEvent.change( input, { target: { value: 'WordPress.com account' } } );
		fireEvent.click( await screen.findByRole( 'tab', { name: 'WordPress.com account' } ) );
		await waitFor( () => expect( section() ).toBe( 'general' ) );
		await waitFor( () =>
			expect( row( 'wpcom-account' ) ).toHaveAttribute( 'data-settings-match' )
		);
	} );

	it( 'returns reset controls without the Reset group title', async () => {
		const { input, matches } = await renderSearch();
		fireEvent.change( input, { target: { value: 'reset' } } );
		expect( matches().map( ( tab ) => tab.getAttribute( 'aria-label' ) ) ).toEqual( [
			'Reset interface',
			'Reset appearance',
		] );
	} );

	it( 'finds the CLI toggle instead of its fieldset title', async () => {
		const { input, section } = await renderSearch();
		fireEvent.change( input, { target: { value: 'CLI' } } );
		expect( screen.queryByRole( 'tab', { name: 'WordPress Studio CLI' } ) ).not.toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'tab', { name: 'Enable the CLI in your terminal' } ) );
		await waitFor( () => expect( section() ).toBe( 'general' ) );
	} );

	it( 'finds the custom domain toggle instead of its heading', async () => {
		const { input, section } = await renderSearch( 'php' );
		fireEvent.change( input, { target: { value: 'local domain' } } );
		expect( screen.queryByRole( 'tab', { name: /^Local domain/ } ) ).not.toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'tab', { name: 'Use custom domain' } ) );
		await waitFor( () => expect( section() ).toBe( 'site' ) );
	} );

	it( 'finds individual credential controls', async () => {
		const { input, section } = await renderSearch( 'php' );
		for ( const label of [ 'Username', 'Password', 'Email' ] ) {
			fireEvent.change( input, { target: { value: label } } );
			fireEvent.click( screen.getByRole( 'tab', { name: label } ) );
			await waitFor( () => expect( section() ).toBe( 'site' ) );
		}
	} );

	it( 'finds controls by description and combines label and description words', async () => {
		const { input, section } = await renderSearch();
		fireEvent.change( input, { target: { value: 'coding standards' } } );
		fireEvent.click( screen.getByRole( 'tab', { name: 'Use custom instructions' } ) );
		await waitFor( () => expect( section() ).toBe( 'instructions' ) );
		fireEvent.change( input, { target: { value: 'default directory' } } );
		expect( screen.getByRole( 'tab', { name: 'Default site folder' } ) ).toBeInTheDocument();
		fireEvent.change( input, { target: { value: 'folder creates' } } );
		fireEvent.keyDown( input, { key: 'Enter' } );
		await waitFor( () => expect( section() ).toBe( 'general' ) );
		await waitFor( () =>
			expect( row( 'default-directory' ) ).toHaveAttribute( 'data-settings-match' )
		);
	} );

	it( 'ranks label matches ahead of description matches', async () => {
		const { input, matches, section } = await renderSearch();
		fireEvent.change( input, { target: { value: 'contrast' } } );
		expect( matches().map( ( tab ) => tab.textContent ) ).toEqual( [
			'ContrastApp',
			'Reset appearanceApp',
		] );
		fireEvent.keyDown( input, { key: 'Enter' } );
		await waitFor( () => expect( section() ).toBe( 'appearance' ) );
		await waitFor( () => expect( row( 'contrast' ) ).toHaveAttribute( 'data-settings-match' ) );
	} );

	it( 'finds reset appearance within its section and opens that section', async () => {
		const { input, section } = await renderSearch();
		fireEvent.change( input, { target: { value: 'appearance' } } );
		expect( screen.queryByRole( 'tab', { name: /^Usage/ } ) ).not.toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'tab', { name: 'Reset appearance' } ) );
		await waitFor( () => expect( section() ).toBe( 'appearance' ) );
	} );

	it( 'searches site settings and supports Enter and Escape', async () => {
		const { input, section } = await renderSearch( 'site' );
		fireEvent.change( input, { target: { value: 'PHP version' } } );
		fireEvent.keyDown( input, { key: 'Enter' } );
		await waitFor( () => expect( section() ).toBe( 'development' ) );
		fireEvent.change( input, { target: { value: 'no-match' } } );
		expect( screen.getByText( 'No settings found.' ) ).toHaveAttribute( 'role', 'status' );
		fireEvent.keyDown( input, { key: 'Escape' } );
		expect( input ).toHaveValue( '' );
		expect( screen.getByRole( 'tab', { name: 'Development' } ) ).toBeVisible();
	} );
} );
