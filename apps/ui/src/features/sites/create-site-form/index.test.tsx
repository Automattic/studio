import { DEFAULT_WORDPRESS_VERSION } from '@studio/common/constants';
import { RecommendedPHPVersion } from '@studio/common/types/php-versions';
import { cleanup, act, fireEvent, screen, waitFor } from '@testing-library/react';
import { useState, type ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createFakeConnector, makeSite, type FakeConnector } from '@/test/fake-connector';
import { renderWithProviders } from '@/test/render';
import { CreateSiteForm } from './index';

type Props = ComponentProps< typeof CreateSiteForm >;
type ProposedPath = { path: string; isEmpty: boolean; isWordPress: boolean };

function deferred< T >() {
	let resolve!: ( value: T ) => void;
	const promise = new Promise< T >( ( done ) => ( resolve = done ) );
	return { promise, resolve: ( value: T ) => act( async () => resolve( value ) ) };
}

const versions = ( ...labels: [ string, string ][] ) =>
	labels.map( ( [ label, value ] ) => ( {
		label,
		value,
		isBeta: label.includes( 'beta' ),
		isDevelopment: false,
	} ) );

async function renderForm(
	initialProps: Partial< Props > = {},
	connector: FakeConnector = createFakeConnector(
		{},
		{ capabilities: { nativeFolderPicker: true, studioLogs: false } }
	)
) {
	const onSubmit = vi.fn();
	let setProps!: ( props: Partial< Props > ) => void;
	function Harness() {
		const [ props, set ] = useState( initialProps );
		setProps = ( next ) => set( ( previous ) => ( { ...previous, ...next } ) );
		return <CreateSiteForm existingDomainNames={ [] } onSubmit={ onSubmit } { ...props } />;
	}
	const view = renderWithProviders( <Harness />, { connector } );
	await screen.findByRole( 'textbox', { name: /Site name/ } );
	return {
		...view,
		connector,
		onSubmit,
		update: ( props: Partial< Props > ) => act( () => setProps( props ) ),
	};
}

const siteName = () => screen.getByRole( 'textbox', { name: /Site name/ } );
const localPath = () => screen.getByLabelText( 'Site folder' );
const submitButton = () => screen.getByTestId( 'create-site-submit' );
const advanced = () => {
	const control = screen.getByRole( 'button', { name: 'Advanced' } );
	if ( control.getAttribute( 'aria-expanded' ) !== 'true' ) fireEvent.click( control );
};
const credentials = () => fireEvent.click( screen.getByRole( 'button', { name: 'Change' } ) );

async function chooseOption( select: string, option: string | RegExp ) {
	fireEvent.click( screen.getByRole( 'combobox', { name: select } ) );
	const item = await screen.findByRole( 'option', { name: option } );
	fireEvent.pointerDown( item, { pointerType: 'mouse' } );
	fireEvent.click( item );
}

afterEach( () => vi.restoreAllMocks() );

describe( 'CreateSiteForm suggestions', () => {
	it( 'shows the generated name as a placeholder and waits for its folder before creating', async () => {
		const pending = deferred< ProposedPath >();
		const connector = createFakeConnector();
		connector.generateProposedSitePath.mockReturnValue( pending.promise );
		const { onSubmit } = await renderForm( { suggestedName: 'Blue Note' }, connector );
		expect( siteName() ).toHaveValue( '' );
		expect( siteName() ).toHaveAttribute( 'placeholder', 'Blue Note' );
		expect( siteName() ).not.toBeRequired();
		expect( siteName() ).toBeValid();
		expect( submitButton() ).toBeEnabled();
		fireEvent.click( submitButton() );
		expect( onSubmit ).not.toHaveBeenCalled();
		await pending.resolve( { path: '/sites/blue-note', isEmpty: true, isWordPress: false } );
		await waitFor( () =>
			expect( onSubmit ).toHaveBeenCalledWith(
				expect.objectContaining( { name: 'Blue Note', path: '/sites/blue-note' } )
			)
		);
	} );

	it( 'uses a typed name and restores the suggestion and folder when it is cleared', async () => {
		const { onSubmit } = await renderForm( { suggestedName: 'Blue Note' } );
		fireEvent.change( siteName(), { target: { value: 'My studio' } } );
		expect( siteName() ).toHaveValue( 'My studio' );
		await waitFor( () => expect( localPath() ).toHaveValue( 'My studio' ) );
		fireEvent.click( submitButton() );
		expect( onSubmit ).toHaveBeenLastCalledWith(
			expect.objectContaining( { name: 'My studio', path: '/sites/My studio' } )
		);
		fireEvent.change( siteName(), { target: { value: '' } } );
		expect( siteName() ).toHaveValue( '' );
		await waitFor( () => expect( localPath() ).toHaveValue( 'Blue Note' ) );
		fireEvent.change( siteName(), { target: { value: ' ' } } );
		expect( localPath() ).toHaveValue( 'Blue Note' );
		expect( siteName() ).toBeValid();
		fireEvent.click( submitButton() );
		expect( onSubmit ).toHaveBeenLastCalledWith(
			expect.objectContaining( { name: 'Blue Note', path: '/sites/Blue Note' } )
		);
	} );

	it( 'keeps a chosen folder in sync with the placeholder after resetting its name', async () => {
		const { user, onSubmit } = await renderForm( {
			suggestedName: 'Blue Note',
			initialValues: { path: '/projects/custom' },
		} );
		await user.click(
			screen.getByRole( 'button', { name: 'Reset folder name to match site name' } )
		);
		expect( localPath() ).toHaveValue( 'blue-note' );
		fireEvent.change( siteName(), { target: { value: 'My bakery' } } );
		expect( localPath() ).toHaveValue( 'my-bakery' );
		fireEvent.change( siteName(), { target: { value: '' } } );
		expect( siteName() ).toHaveValue( '' );
		expect( localPath() ).toHaveValue( 'blue-note' );
		fireEvent.click( submitButton() );
		await waitFor( () =>
			expect( onSubmit ).toHaveBeenCalledWith(
				expect.objectContaining( { name: 'Blue Note', path: '/projects/blue-note' } )
			)
		);
	} );

	it( 'submits the suggested name with a custom domain without filling the name input', async () => {
		const { onSubmit } = await renderForm( { suggestedName: 'Hello Dolly' } );
		await waitFor( () => expect( localPath() ).toHaveValue( 'Hello Dolly' ) );
		advanced();
		fireEvent.change( screen.getByRole( 'textbox', { name: 'Domain name' } ), {
			target: { value: 'hello-dolly.wp.local' },
		} );
		expect( siteName() ).toHaveValue( '' );
		fireEvent.click( submitButton() );
		expect( onSubmit ).toHaveBeenCalledWith(
			expect.objectContaining( { name: 'Hello Dolly', customDomain: 'hello-dolly.wp.local' } )
		);
	} );

	it( 'runs the site on a MySQL server, naming the database after the site', async () => {
		const { onSubmit } = await renderForm( { suggestedName: 'Hello Dolly' } );
		await waitFor( () => expect( localPath() ).toHaveValue( 'Hello Dolly' ) );
		advanced();
		await chooseOption( 'Database', /MySQL server/ );
		fireEvent.change( screen.getByLabelText( 'MySQL password' ), { target: { value: 'secret' } } );
		fireEvent.click( submitButton() );
		expect( onSubmit ).toHaveBeenCalledWith(
			expect.objectContaining( {
				mysql: { host: '127.0.0.1:3306', user: 'root', password: 'secret', name: 'hello_dolly' },
			} )
		);
	} );

	it( 'keeps the MySQL choice in the draft, and leaves it out where MySQL isn’t allowed', async () => {
		const onDraftChange = vi.fn();
		await renderForm( { suggestedName: 'Hello Dolly', onDraftChange } );
		advanced();
		await chooseOption( 'Database', /MySQL server/ );
		fireEvent.change( screen.getByLabelText( 'MySQL user' ), { target: { value: 'me' } } );
		const draft = onDraftChange.mock.lastCall![ 0 ];
		cleanup();

		const { onSubmit } = await renderForm( { suggestedName: 'Hello Dolly', draft } );
		advanced();
		expect( screen.getByLabelText( 'MySQL user' ) ).toHaveValue( 'me' );
		cleanup();

		const imported = await renderForm( {
			suggestedName: 'Hello Dolly',
			draft,
			allowsMysql: false,
		} );
		await waitFor( () => expect( localPath() ).toHaveValue( 'Hello Dolly' ) );
		fireEvent.click( submitButton() );
		expect( imported.onSubmit ).toHaveBeenCalledWith(
			expect.objectContaining( { mysql: undefined } )
		);
		expect( onSubmit ).not.toHaveBeenCalled();
	} );

	it( 'keeps a typed name when the placeholder suggestion arrives later', async () => {
		const { update } = await renderForm( {
			selectedFolder: {
				name: 'Selected folder',
				path: '/sites/selected-folder',
				isEmpty: true,
				isWordPress: false,
			},
		} );
		fireEvent.change( siteName(), { target: { value: 'My studio' } } );
		update( { suggestedName: 'Blue Note' } );
		expect( siteName() ).toHaveValue( 'My studio' );
		expect( siteName() ).toHaveAttribute( 'placeholder', 'Blue Note' );
	} );

	it( 'applies later suggestions only to the fields the user has not edited', async () => {
		const { update } = await renderForm();
		fireEvent.change( siteName(), { target: { value: 'My manual name' } } );
		advanced();
		fireEvent.change( screen.getByLabelText( 'WordPress version' ), { target: { value: '6.8' } } );
		update( {
			initialValues: {
				name: 'Blueprint name',
				phpVersion: '8.3',
				wpVersion: '6.7',
				adminUsername: 'blueprint-admin',
			},
		} );
		expect( siteName() ).toHaveValue( 'My manual name' );
		expect( screen.getByLabelText( 'WordPress version' ) ).toHaveValue( '6.8' );
		expect( screen.getByRole( 'combobox', { name: 'PHP version' } ) ).toHaveTextContent( '8.3' );
		credentials();
		expect( screen.getByLabelText( /Username/ ) ).toHaveValue( 'blueprint-admin' );
	} );

	it( 'starts from the fields edited in an earlier opening, over suggestions', async () => {
		const onDraftChange = vi.fn();
		const { unmount } = await renderForm( { initialValues: { name: 'Proposed' }, onDraftChange } );
		fireEvent.change( siteName(), { target: { value: 'My draft ' } } );
		unmount();
		await renderForm( {
			initialValues: { name: 'Proposed', adminUsername: 'blueprint-admin' },
			draft: onDraftChange.mock.lastCall?.[ 0 ],
			onDraftChange,
		} );
		expect( siteName() ).toHaveValue( 'My draft ' );
		advanced();
		credentials();
		expect( screen.getByLabelText( /Username/ ) ).toHaveValue( 'blueprint-admin' );
		expect( onDraftChange ).toHaveBeenLastCalledWith( { name: 'My draft ' } );
	} );

	it( 'replaces earlier suggestions and restores defaults, keeping edits', async () => {
		const { update } = await renderForm( { initialValues: { name: 'Suggested site' } } );
		advanced();
		credentials();
		const defaultPassword = ( screen.getByLabelText( /Password/ ) as HTMLInputElement ).value;
		update( {
			initialValues: {
				name: 'First Blueprint',
				path: '/sites/first-blueprint',
				phpVersion: '8.3',
				wpVersion: '6.7',
				customDomain: 'first.local',
				enableHttps: true,
				adminUsername: 'first-admin',
				adminPassword: 'first-password',
				adminEmail: 'first@example.com',
			},
		} );
		fireEvent.change( screen.getByLabelText( /Username/ ), {
			target: { value: 'manual-admin' },
		} );
		update( { initialValues: { name: 'Second Blueprint', adminEmail: 'second@example.com' } } );

		expect( siteName() ).toHaveValue( 'Second Blueprint' );
		await waitFor( () =>
			expect( localPath() ).toHaveAttribute( 'title', '/sites/Second Blueprint' )
		);
		expect( screen.getByRole( 'combobox', { name: 'PHP version' } ) ).toHaveTextContent(
			RecommendedPHPVersion
		);
		expect( screen.getByLabelText( 'WordPress version' ) ).toHaveValue( DEFAULT_WORDPRESS_VERSION );
		expect( screen.getByLabelText( /Username/ ) ).toHaveValue( 'manual-admin' );
		expect( screen.getByLabelText( /Password/ ) ).toHaveValue( defaultPassword );
		expect( screen.getByLabelText( /Email/ ) ).toHaveValue( 'second@example.com' );
		credentials();
		expect( screen.getByLabelText( 'Domain name' ) ).toHaveValue( 'localhost' );
		credentials();

		update( { initialValues: { name: 'Suggested site' } } );
		expect( siteName() ).toHaveValue( 'Suggested site' );
		expect( screen.getByLabelText( /Username/ ) ).toHaveValue( 'manual-admin' );
		expect( screen.getByLabelText( /Email/ ) ).toHaveValue( 'admin@localhost.com' );
	} );

	it( 'shows validation errors from suggestions', async () => {
		const { update } = await renderForm( { initialValues: { name: 'Blueprint site' } } );
		update( { initialValues: { name: 'Blueprint site', customDomain: 'example.com' } } );
		advanced();
		expect( await screen.findByText( 'The domain name must end with .local' ) ).toBeVisible();
		const domain = screen.getByLabelText( 'Domain name' );
		expect( domain ).toBeInvalid();
		fireEvent.change( domain, { target: { value: 'example.local' } } );
		await waitFor( () => expect( domain ).toBeValid() );
	} );

	it( 'keeps localhost when reopening over a Blueprint domain suggestion', async () => {
		const initialValues = { name: 'Shop', customDomain: 'shop.local', enableHttps: true };
		const onDraftChange = vi.fn();
		const { unmount } = await renderForm( { initialValues, onDraftChange } );
		advanced();
		fireEvent.change( screen.getByLabelText( 'Domain name' ), {
			target: { value: 'localhost' },
		} );
		unmount();

		const { onSubmit } = await renderForm( {
			initialValues,
			draft: onDraftChange.mock.lastCall?.[ 0 ],
		} );
		advanced();
		expect( screen.getByLabelText( 'Domain name' ) ).toHaveValue( 'localhost' );
		expect( screen.getByRole( 'switch', { name: 'Enable HTTPS' } ) ).toHaveAttribute(
			'aria-disabled',
			'true'
		);
		await waitFor( () => expect( submitButton() ).toBeEnabled() );
		fireEvent.click( submitButton() );
		expect( onSubmit ).toHaveBeenCalledWith(
			expect.objectContaining( { customDomain: undefined, enableHttps: false } )
		);
	} );
} );

describe( 'CreateSiteForm path', () => {
	it.each( [ '/projects/custom', 'C:\\Users\\Rich\\Studio\\custom' ] )(
		'restores automatic folder naming while preserving the parent: %s',
		async ( path ) => {
			const { user, connector, onSubmit } = await renderForm( {
				initialValues: { name: 'Café & Bakery!', path },
			} );
			const parent = path.slice( 0, -'custom'.length );
			connector.selectSiteFolder.mockImplementation( async ( selectedPath ) => ( {
				path: selectedPath,
				name: 'folder',
				isEmpty: true,
				isWordPress: false,
			} ) );
			const reset = () =>
				screen.queryByRole( 'button', { name: 'Reset folder name to match site name' } );
			expect( reset() ).toBeVisible();
			await user.click( reset()! );
			expect( localPath() ).toHaveValue( 'cafe-bakery' );
			expect( localPath() ).toHaveAttribute( 'title', parent + 'cafe-bakery' );
			expect( localPath() ).toHaveFocus();
			expect( reset() ).not.toBeInTheDocument();
			fireEvent.change( siteName(), { target: { value: 'New title' } } );
			expect( localPath() ).toHaveValue( 'new-title' );
			expect( reset() ).not.toBeInTheDocument();
			fireEvent.change( siteName(), { target: { value: '' } } );
			expect( localPath() ).toHaveValue( '' );
			expect( localPath() ).toHaveAttribute( 'title', parent );
			fireEvent.change( siteName(), { target: { value: 'New title' } } );
			expect( localPath() ).toHaveValue( 'new-title' );
			fireEvent.change( localPath(), { target: { value: 'independent' } } );
			fireEvent.change( siteName(), { target: { value: 'Another title' } } );
			expect( localPath() ).toHaveValue( 'independent' );
			await user.click( reset()! );
			expect( localPath() ).toHaveValue( 'another-title' );
			fireEvent.click( submitButton() );
			await waitFor( () =>
				expect( onSubmit ).toHaveBeenCalledWith(
					expect.objectContaining( { name: 'Another title', path: parent + 'another-title' } )
				)
			);
			expect( connector.selectSiteFolder ).toHaveBeenCalledWith( parent + 'another-title', {
				usePath: true,
			} );
		}
	);

	it( 'keeps restored automatic naming when reopening the draft', async () => {
		const onDraftChange = vi.fn();
		const { user, unmount } = await renderForm( {
			initialValues: { name: 'Bakery', path: '/projects/custom' },
			onDraftChange,
		} );
		await user.click(
			screen.getByRole( 'button', { name: 'Reset folder name to match site name' } )
		);
		const draft = onDraftChange.mock.lastCall?.[ 0 ];
		unmount();
		await renderForm( { initialValues: { name: 'Bakery' }, draft } );
		fireEvent.change( siteName(), { target: { value: 'New Bakery' } } );
		expect( localPath() ).toHaveValue( 'new-bakery' );
		expect( localPath() ).toHaveAttribute( 'title', '/projects/new-bakery' );
	} );

	it( 'matches a new suggested title when restoring an automatically named draft', async () => {
		await renderForm( {
			initialValues: { name: 'New Blueprint' },
			draft: { path: '/projects/old-blueprint', matchSiteName: true },
		} );
		expect( localPath() ).toHaveValue( 'new-blueprint' );
		expect( localPath() ).toHaveAttribute( 'title', '/projects/new-blueprint' );
		fireEvent.change( siteName(), { target: { value: 'Updated title' } } );
		expect( localPath() ).toHaveValue( 'updated-title' );
	} );

	it( 'does not offer a reset for an empty site name or an existing WordPress location', async () => {
		const { update } = await renderForm( { initialValues: { name: '', path: '/sites/custom' } } );
		const reset = () =>
			screen.queryByRole( 'button', { name: 'Reset folder name to match site name' } );
		expect( reset() ).not.toBeInTheDocument();
		fireEvent.change( siteName(), { target: { value: 'Custom title' } } );
		expect( reset() ).toBeVisible();
		update( { requiresExistingPath: true } );
		expect( localPath() ).toHaveAttribute( 'readonly' );
		expect( reset() ).not.toBeInTheDocument();
	} );

	it( 'validates the reset destination before allowing source files to be imported', async () => {
		const { user, connector, onSubmit } = await renderForm( {
			initialValues: { name: 'Existing', path: '/sites/custom' },
			requiresEmptyPath: true,
		} );
		connector.selectSiteFolder.mockImplementation( async ( path ) => ( {
			path,
			name: 'folder',
			isEmpty: path !== '/sites/existing',
			isWordPress: path === '/sites/existing',
		} ) );
		await user.click(
			screen.getByRole( 'button', { name: 'Reset folder name to match site name' } )
		);
		fireEvent.click( submitButton() );
		await screen.findByText(
			'Choose an empty folder to use a source. The selected folder already contains a WordPress site.'
		);
		await waitFor( () => expect( submitButton() ).toBeDisabled() );
		expect( onSubmit ).not.toHaveBeenCalled();
		fireEvent.change( siteName(), { target: { value: 'Fresh' } } );
		expect( localPath() ).toHaveValue( 'fresh' );
		fireEvent.click( submitButton() );
		await waitFor( () =>
			expect( onSubmit ).toHaveBeenCalledWith( expect.objectContaining( { path: '/sites/fresh' } ) )
		);
	} );

	it( 'keeps Change visible and disabled when the host has no folder picker', async () => {
		const connector = createFakeConnector(
			{},
			{ capabilities: { nativeFolderPicker: false, studioLogs: false } }
		);
		const { user } = await renderForm( { initialValues: { name: 'Bakery' } }, connector );
		const change = screen.getByRole( 'button', { name: 'Change…' } );
		expect( change ).toBeVisible();
		expect( change ).toBeDisabled();
		await user.click( change );
		expect( connector.selectSiteFolder ).not.toHaveBeenCalled();
	} );

	it( 'keeps the parent fixed and lets the folder name diverge from the site name', async () => {
		const { user, onSubmit } = await renderForm();
		const parent = await screen.findByRole( 'group', { name: 'Parent folder' } );
		await waitFor( () => expect( parent ).toHaveTextContent( '/sites/' ) );
		expect( parent ).toHaveAttribute( 'aria-disabled', 'true' );
		expect( parent.querySelector( 'input, textarea' ) ).toBeNull();
		expect( localPath() ).toHaveValue( '' );
		fireEvent.change( siteName(), { target: { value: 'Bakery' } } );
		await waitFor( () => expect( localPath() ).toHaveValue( 'Bakery' ) );
		expect( localPath() ).not.toHaveAttribute( 'readonly' );
		await user.clear( localPath() );
		await user.type( localPath(), 'independent-folder' );
		fireEvent.change( siteName(), { target: { value: 'Different title' } } );
		expect( localPath() ).toHaveValue( 'independent-folder' );
		expect( parent ).toHaveTextContent( '/sites/' );
		expect( localPath() ).toHaveAttribute( 'title', '/sites/independent-folder' );
		fireEvent.click( submitButton() );
		await waitFor( () =>
			expect( onSubmit ).toHaveBeenCalledWith(
				expect.objectContaining( { name: 'Different title', path: '/sites/independent-folder' } )
			)
		);
	} );

	it.each( [ '../outside', 'other/folder', 'other\\folder' ] )(
		'prevents editing the parent through %s',
		async ( name ) => {
			await renderForm( { initialValues: { name: 'Bakery' } } );
			await waitFor( () => expect( localPath() ).toHaveValue( 'Bakery' ) );
			fireEvent.change( localPath(), { target: { value: name } } );
			expect( localPath() ).toHaveValue( 'Bakery' );
			expect( localPath() ).toHaveAttribute( 'title', '/sites/Bakery' );
		}
	);

	it.each( [ '.', '..' ] )( 'refuses the folder name "%s"', async ( name ) => {
		const { onSubmit } = await renderForm( { initialValues: { name: 'Bakery' } } );
		await waitFor( () => expect( localPath() ).toHaveValue( 'Bakery' ) );
		fireEvent.change( localPath(), { target: { value: name } } );
		expect( submitButton() ).toBeDisabled();
		fireEvent.submit( submitButton().closest( 'form' )! );
		expect( onSubmit ).not.toHaveBeenCalled();
	} );

	it.each( [ '/projects/custom', 'C:\\Users\\Rich\\Studio\\custom' ] )(
		'restores the title-derived name after clearing the slug in %s',
		async ( path ) => {
			const { user } = await renderForm( { initialValues: { name: 'Café & Bakery!', path } } );
			await user.clear( localPath() );
			expect( localPath() ).toHaveValue( '' );
			expect( localPath() ).not.toBeInvalid();
			expect( screen.queryByText( 'Site folder is required.' ) ).not.toBeInTheDocument();
			await user.tab();
			expect( localPath() ).toHaveValue( 'cafe-bakery' );
			expect( localPath() ).toHaveAttribute(
				'title',
				path.slice( 0, -'custom'.length ) + 'cafe-bakery'
			);
			fireEvent.change( siteName(), { target: { value: 'New Bakery' } } );
			expect( localPath() ).toHaveValue( 'new-bakery' );
			await user.clear( localPath() );
			await user.type( localPath(), 'independent' );
			fireEvent.change( siteName(), { target: { value: 'Another Bakery' } } );
			expect( localPath() ).toHaveValue( 'independent' );
		}
	);

	it( 'submits the title-derived destination when the slug is cleared without blurring', async () => {
		const { user, onSubmit } = await renderForm( {
			initialValues: { name: 'Café & Bakery!', path: '/projects/custom' },
		} );
		await user.clear( localPath() );
		fireEvent.submit( submitButton().closest( 'form' )! );
		await waitFor( () =>
			expect( onSubmit ).toHaveBeenCalledWith(
				expect.objectContaining( { path: '/projects/cafe-bakery' } )
			)
		);
	} );

	it( 'does not add a folder-required error when both the title and slug are empty', async () => {
		const { user, onSubmit } = await renderForm( {
			initialValues: { name: 'Bakery', path: '/projects/custom' },
		} );
		await user.clear( siteName() );
		await user.clear( localPath() );
		await user.tab();
		expect( localPath() ).toHaveValue( '' );
		expect( localPath() ).not.toBeInvalid();
		expect( screen.queryByText( 'Site folder is required.' ) ).not.toBeInTheDocument();
		fireEvent.submit( submitButton().closest( 'form' )! );
		expect( onSubmit ).not.toHaveBeenCalled();
		fireEvent.change( siteName(), { target: { value: 'New Bakery' } } );
		expect( localPath() ).toHaveValue( 'new-bakery' );
	} );

	it( 'validates typed destination names against existing WordPress sites', async () => {
		const { connector, onSubmit } = await renderForm( {
			initialValues: { name: 'Import' },
			requiresEmptyPath: true,
		} );
		connector.selectSiteFolder.mockImplementation( async ( path ) => ( {
			path,
			name: 'folder',
			isEmpty: path !== '/sites/existing',
			isWordPress: path === '/sites/existing',
		} ) );
		fireEvent.change( localPath(), { target: { value: 'existing' } } );
		await screen.findByText(
			'Choose an empty folder to use a source. The selected folder already contains a WordPress site.'
		);
		expect( submitButton() ).toBeDisabled();
		fireEvent.change( localPath(), { target: { value: 'fresh' } } );
		fireEvent.click( submitButton() );
		await waitFor( () =>
			expect( onSubmit ).toHaveBeenCalledWith( expect.objectContaining( { path: '/sites/fresh' } ) )
		);
	} );

	it.each( [ '/projects/chosen', 'C:\\Users\\Rich\\Studio\\chosen', '\\\\server\\share\\chosen' ] )(
		'preserves the chosen full path when the title changes: %s',
		async ( path ) => {
			const { connector } = await renderForm( { initialValues: { name: 'Bakery' } } );
			connector.selectSiteFolder.mockResolvedValue( {
				name: 'chosen',
				path,
				isEmpty: true,
				isWordPress: false,
			} );
			fireEvent.click( screen.getByRole( 'button', { name: 'Change…' } ) );
			await waitFor( () => expect( localPath() ).toHaveAttribute( 'title', path ) );
			fireEvent.change( siteName(), { target: { value: 'Unrelated title' } } );
			expect( localPath() ).toHaveAttribute( 'title', path );
			expect( localPath() ).not.toHaveAttribute( 'readonly' );
		}
	);

	it( 'rejects an existing WordPress destination for an imported source and accepts an empty replacement', async () => {
		const { connector, onSubmit } = await renderForm( {
			initialValues: { name: 'Import' },
			requiresEmptyPath: true,
		} );
		connector.selectSiteFolder.mockResolvedValue( {
			name: 'existing',
			path: '/sites/existing',
			isEmpty: false,
			isWordPress: true,
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Change…' } ) );
		await screen.findByText(
			'Choose an empty folder to use a source. The selected folder already contains a WordPress site.'
		);
		expect( submitButton() ).toBeDisabled();
		fireEvent.submit( submitButton().closest( 'form' )! );
		expect( onSubmit ).not.toHaveBeenCalled();
		connector.selectSiteFolder.mockResolvedValue( {
			name: 'empty',
			path: '/sites/empty',
			isEmpty: true,
			isWordPress: false,
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Change…' } ) );
		await waitFor( () => expect( submitButton() ).toBeEnabled() );
		fireEvent.click( submitButton() );
		await waitFor( () =>
			expect( onSubmit ).toHaveBeenCalledWith( expect.objectContaining( { path: '/sites/empty' } ) )
		);
	} );

	it( 'keeps validation pending, with submit available, while a suggested name resolves', async () => {
		const pending = deferred< ProposedPath >();
		const connector = createFakeConnector();
		connector.generateProposedSitePath.mockReturnValue( pending.promise );
		const { update } = await renderForm( {}, connector );
		update( { initialValues: { name: 'Suggested site' } } );
		expect( screen.queryByText( '1 error found' ) ).not.toBeInTheDocument();
		expect( submitButton() ).toBeEnabled();
		await pending.resolve( { path: '/sites/suggested', isEmpty: true, isWordPress: false } );
		await waitFor( () => expect( submitButton() ).toBeEnabled() );
	} );

	it( 'ignores a generated path once the site name has changed', async () => {
		const first = deferred< ProposedPath >();
		const second = deferred< ProposedPath >();
		const connector = createFakeConnector();
		connector.generateProposedSitePath
			.mockReturnValueOnce( first.promise )
			.mockReturnValueOnce( second.promise );
		await renderForm( { initialValues: { name: 'First' } }, connector );
		await waitFor( () =>
			expect( connector.generateProposedSitePath ).toHaveBeenCalledWith( 'First' )
		);
		fireEvent.change( siteName(), { target: { value: 'Second' } } );
		await waitFor( () =>
			expect( connector.generateProposedSitePath ).toHaveBeenCalledWith( 'Second' )
		);
		await second.resolve( { path: '/sites/second', isEmpty: true, isWordPress: false } );
		advanced();
		expect( localPath() ).toHaveAttribute( 'title', '/sites/second' );
		await first.resolve( { path: '/sites/first', isEmpty: true, isWordPress: false } );
		expect( localPath() ).toHaveAttribute( 'title', '/sites/second' );
	} );

	it( 'does not regenerate the path while it submits', async () => {
		const { connector, update } = await renderForm( { initialValues: { name: 'Created site' } } );
		advanced();
		await waitFor( () => expect( localPath() ).toHaveAttribute( 'title', '/sites/Created site' ) );
		connector.generateProposedSitePath.mockClear();
		update( { isSubmitting: true, initialValues: { name: 'Created site' } } );
		expect( connector.generateProposedSitePath ).not.toHaveBeenCalled();
		expect( localPath() ).toHaveAttribute( 'title', '/sites/Created site' );
	} );

	it( 'queues a submit until the path resolves', async () => {
		const pending = deferred< ProposedPath >();
		const connector = createFakeConnector();
		connector.generateProposedSitePath.mockReturnValue( pending.promise );
		const { onSubmit } = await renderForm( {}, connector );
		fireEvent.change( siteName(), { target: { value: 'My site' } } );
		expect( submitButton() ).toBeEnabled();
		fireEvent.click( submitButton() );
		expect( screen.getByRole( 'button', { name: 'Adding site Add site' } ) ).toHaveAttribute(
			'aria-disabled',
			'true'
		);
		expect( screen.getByRole( 'button', { name: 'Advanced' } ) ).toBeDisabled();
		expect( onSubmit ).not.toHaveBeenCalled();
		await pending.resolve( { path: '/sites/my-site', isEmpty: true, isWordPress: false } );
		await waitFor( () =>
			expect( onSubmit ).toHaveBeenCalledWith(
				expect.objectContaining( { path: '/sites/my-site' } )
			)
		);
		expect( submitButton() ).toHaveAccessibleName( 'Add site' );
	} );

	it( 'cancels a queued submit, and its loading state, when the form is edited', async () => {
		const pending = deferred< ProposedPath >();
		const connector = createFakeConnector();
		connector.generateProposedSitePath.mockReturnValue( pending.promise );
		const { onSubmit } = await renderForm( {}, connector );
		fireEvent.change( siteName(), { target: { value: 'My site' } } );
		fireEvent.click( submitButton() );
		expect( submitButton() ).toHaveAccessibleName( 'Adding site Add site' );
		fireEvent.change( siteName(), { target: { value: 'My other site' } } );
		expect( submitButton() ).toHaveAccessibleName( 'Add site' );
		expect( submitButton() ).toBeEnabled();
		await pending.resolve( { path: '/sites/my-other-site', isEmpty: true, isWordPress: false } );
		advanced();
		await waitFor( () => expect( localPath() ).toHaveAttribute( 'title', '/sites/my-other-site' ) );
		expect( submitButton() ).toHaveAccessibleName( 'Add site' );
		expect( onSubmit ).not.toHaveBeenCalled();
	} );

	it( 'keeps a chosen folder over a generated one still pending', async () => {
		const pending = deferred< ProposedPath >();
		const { connector, onSubmit } = await renderForm( { initialValues: { name: 'Pending' } } );
		connector.generateProposedSitePath.mockReturnValue( pending.promise );
		connector.selectSiteFolder.mockResolvedValue( {
			name: 'manual',
			path: '/sites/manual',
			isEmpty: true,
			isWordPress: false,
		} );
		advanced();
		fireEvent.click( screen.getByRole( 'button', { name: 'Change…' } ) );
		await pending.resolve( { path: '/sites/generated', isEmpty: true, isWordPress: false } );
		expect( localPath() ).toHaveAttribute( 'title', '/sites/manual' );
		await waitFor( () => expect( submitButton() ).toBeEnabled() );
		fireEvent.click( submitButton() );
		await waitFor( () =>
			expect( onSubmit ).toHaveBeenCalledWith(
				expect.objectContaining( { path: '/sites/manual' } )
			)
		);
	} );

	it( 'checks a chosen folder, and adds an existing WordPress site as it is', async () => {
		const onExistingChange = vi.fn();
		const { connector } = await renderForm( {
			initialValues: { name: 'Typed' },
			onExistingChange,
		} );
		connector.selectSiteFolder.mockImplementation( async ( path ) => ( {
			name: 'Typed',
			path: path ?? '',
			isEmpty: false,
			isWordPress: path === '/sites/wordpress',
		} ) );
		advanced();
		connector.selectSiteFolder.mockResolvedValueOnce( {
			name: 'Full',
			path: '/sites/full',
			isEmpty: false,
			isWordPress: false,
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Change…' } ) );
		await waitFor( () =>
			expect( localPath() ).toHaveAccessibleDescription(
				/Choose an empty folder or an existing WordPress site./
			)
		);
		connector.selectSiteFolder.mockResolvedValue( {
			name: 'WordPress',
			path: '/sites/wordpress',
			isEmpty: false,
			isWordPress: true,
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Change…' } ) );
		await waitFor( () => expect( localPath() ).toHaveValue( '/sites/wordpress' ) );
		expect( localPath() ).not.toHaveAttribute( 'aria-describedby' );
		advanced();
		expect( screen.queryByLabelText( /Username/ ) ).not.toBeInTheDocument();
		await waitFor( () =>
			expect( screen.queryByLabelText( 'Domain name' ) ).not.toBeInTheDocument()
		);
		await waitFor( () =>
			expect( screen.queryByText( 'WordPress version' ) ).not.toBeInTheDocument()
		);
		expect( onExistingChange ).toHaveBeenLastCalledWith( true );
	} );

	it( 'refuses an existing WordPress site when the folder must start empty', async () => {
		const connector = createFakeConnector();
		connector.generateProposedSitePath.mockResolvedValue( {
			path: '/sites/occupied',
			isEmpty: false,
			isWordPress: true,
		} );
		await renderForm( { initialValues: { name: 'Occupied' }, requiresEmptyPath: true }, connector );
		await waitFor( () =>
			expect( localPath() ).toHaveAccessibleDescription( /Choose an empty folder to use a source/ )
		);
		expect( screen.getByRole( 'button', { name: 'Add site' } ) ).toBeDisabled();
	} );

	it( 'shows folder errors beside the path without opening Advanced or moving focus', async () => {
		const connector = createFakeConnector();
		connector.generateProposedSitePath.mockResolvedValue( {
			path: '/sites/full',
			isEmpty: false,
			isWordPress: false,
		} );
		await renderForm( { initialValues: { name: 'Full' } }, connector );
		expect( siteName() ).toHaveFocus();
		await waitFor( () =>
			expect( localPath() ).toHaveAccessibleDescription(
				/Choose an empty folder or an existing WordPress site./
			)
		);
		expect( localPath() ).toBeVisible();
		expect( screen.getByRole( 'button', { name: 'Advanced' } ) ).toHaveAttribute(
			'aria-expanded',
			'false'
		);
		expect( siteName() ).toHaveFocus();
		expect( submitButton() ).toBeDisabled();
	} );

	it( 'checks the folder against every site with a single call', async () => {
		const sites = [ 'one', 'two', 'taken' ].map( ( name ) =>
			makeSite( { id: name, name, path: `/sites/${ name }` } )
		);
		const { connector } = await renderForm( {}, createFakeConnector( { sites } ) );
		fireEvent.change( siteName(), { target: { value: 'taken' } } );
		await screen.findByText( /Another WordPress Studio site already uses this folder/ );
		expect( connector.findSamePath ).toHaveBeenCalledOnce();
	} );

	it( 'says when no folder can be suggested for the name', async () => {
		const connector = createFakeConnector();
		connector.generateProposedSitePath.mockRejectedValue( new Error( 'offline' ) );
		await renderForm( { initialValues: { name: 'Unavailable' } }, connector );
		expect(
			await screen.findByText( 'Unable to suggest a folder for this site name.' )
		).toBeVisible();
		expect( submitButton() ).toBeDisabled();
	} );

	it( 'marks the focused folder picker invalid as soon as a picked folder fails', async () => {
		const connector = createFakeConnector();
		connector.selectSiteFolder.mockResolvedValue( {
			name: 'taken',
			path: '/sites/taken',
			isEmpty: false,
			isWordPress: false,
		} );
		await renderForm( { initialValues: { name: 'Site' } }, connector );
		advanced();
		await waitFor( () => expect( localPath() ).toHaveAttribute( 'title', '/sites/Site' ) );
		const picker = screen.getByRole( 'button', {
			name: 'Change…',
		} );
		picker.focus();
		fireEvent.click( picker );
		expect( await screen.findByRole( 'alert' ) ).toHaveTextContent(
			'Choose an empty folder or an existing WordPress site.'
		);
		expect( picker ).toHaveFocus();
		expect( localPath() ).toBeInvalid();
	} );
} );

describe( 'CreateSiteForm fields', () => {
	it( 'reveals advanced settings inside the form and preserves edits when collapsed', async () => {
		const { user } = await renderForm( { initialValues: { name: 'Bakery' } } );
		const control = screen.getByRole( 'button', { name: 'Advanced' } );
		expect( control ).toHaveAttribute( 'aria-expanded', 'false' );
		expect( screen.queryByRole( 'combobox', { name: 'PHP version' } ) ).not.toBeInTheDocument();
		await user.click( control );
		const region = screen.getByRole( 'region', { name: 'Advanced' } );
		expect( siteName().closest( 'form' ) ).toContainElement( region );
		expect( control ).toHaveAttribute( 'aria-controls', region.id );
		await waitFor( () =>
			expect( region ).toContainElement( document.activeElement as HTMLElement )
		);
		await user.click( siteName() );
		expect( control ).toHaveAttribute( 'aria-expanded', 'true' );
		await chooseOption( 'PHP version', '8.3' );
		fireEvent.click( control );
		expect( control ).toHaveAttribute( 'aria-expanded', 'false' );
		await waitFor( () =>
			expect( screen.queryByRole( 'combobox', { name: 'PHP version' } ) ).not.toBeInTheDocument()
		);
		fireEvent.click( control );
		expect( screen.getByRole( 'combobox', { name: 'PHP version' } ) ).toHaveTextContent( '8.3' );
	} );

	it( 'offers file access choices without a PHP runtime choice', async () => {
		const { onSubmit } = await renderForm( { initialValues: { name: 'Runtime' } } );
		advanced();
		expect( screen.queryByRole( 'combobox', { name: /runtime/i } ) ).not.toBeInTheDocument();
		expect( screen.getByRole( 'combobox', { name: 'File access' } ) ).toHaveTextContent(
			'All files'
		);
		await chooseOption( 'File access', /^Site directory/ );
		await waitFor( () => expect( submitButton() ).toBeEnabled() );
		fireEvent.click( submitButton() );
		expect( onSubmit ).toHaveBeenCalledWith(
			expect.objectContaining( { fileAccess: 'site-directory' } )
		);
		expect( onSubmit.mock.calls[ 0 ][ 0 ] ).not.toHaveProperty( 'runtime' );
	} );

	it.each( [
		[ '4.9', 'Auto-update (6.8)', versions( [ '6.8', 'latest' ], [ '6.8', '6.8' ] ) ],
		[
			'6.5',
			'6.5.13',
			versions( [ '6.8', 'latest' ], [ '6.8.1', '6.8.1' ], [ '6.5.13', '6.5.13' ] ),
		],
	] )( 'maps a suggested WordPress %s to %s', async ( wpVersion, shown, available ) => {
		const connector = createFakeConnector();
		connector.getWordPressVersions.mockResolvedValue( available );
		await renderForm( { initialValues: { name: 'Old Blueprint', wpVersion } }, connector );
		advanced();
		await waitFor( () =>
			expect( screen.getByRole( 'combobox', { name: 'WordPress version' } ) ).toHaveTextContent(
				shown
			)
		);
	} );

	it( "says when a suggested WordPress version can't be installed", async () => {
		const connector = createFakeConnector();
		connector.getWordPressVersions.mockResolvedValue(
			versions( [ '6.8', 'latest' ], [ '6.8.1', '6.8.1' ] )
		);
		await renderForm( { initialValues: { name: 'Old Blueprint', wpVersion: '5.9' } }, connector );
		advanced();
		expect(
			await screen.findByText(
				"This Blueprint asks for WordPress 5.9, which WordPress Studio can't install."
			)
		).toBeVisible();
		expect( screen.getByRole( 'combobox', { name: 'WordPress version' } ) ).toHaveTextContent(
			'Auto-update (6.8)'
		);
	} );

	it( 'names the version a new site will be created with, and submits a beta', async () => {
		const connector = createFakeConnector();
		connector.getWordPressVersions.mockResolvedValue(
			versions( [ '6.9', 'latest' ], [ '7.0-beta1', '7.0-beta1' ], [ '6.9', '6.9' ] )
		);
		const { onSubmit } = await renderForm( { initialValues: { name: 'New site' } }, connector );
		advanced();
		await waitFor( () =>
			expect( screen.getByRole( 'combobox', { name: 'WordPress version' } ) ).toHaveTextContent(
				'Auto-update (6.9)'
			)
		);
		await chooseOption( 'WordPress version', '7.0-beta1' );
		fireEvent.click( screen.getByRole( 'combobox', { name: 'WordPress version' } ) );
		expect(
			await screen.findByRole( 'option', { name: /Auto-update \(6\.9\)/ } )
		).toHaveTextContent( /^Auto-update \(6\.9\)$/ );
		expect( screen.getByRole( 'group', { name: 'Beta & Nightly' } ) ).toBeInTheDocument();
		fireEvent.keyDown( screen.getByRole( 'listbox' ), { key: 'Escape' } );
		await waitFor( () => expect( submitButton() ).toBeEnabled() );
		fireEvent.click( submitButton() );
		expect( onSubmit ).toHaveBeenCalledWith(
			expect.objectContaining( { wpVersion: '7.0-beta1' } )
		);
	} );

	it( 'locks the WordPress version to Auto-update while offline', async () => {
		vi.spyOn( navigator, 'onLine', 'get' ).mockReturnValue( false );
		await renderForm( { initialValues: { name: 'Offline site', wpVersion: '6.7' } } );
		advanced();
		const select = screen.getByRole( 'combobox', { name: 'WordPress version' } );
		expect( select ).toBeDisabled();
		await waitFor( () => expect( select ).toHaveTextContent( 'Auto-update' ) );
	} );

	it( 'clears name errors on focus and revalidates on blur while preventing an empty submission', async () => {
		const { onSubmit } = await renderForm( { initialValues: { name: 'Named site' } } );
		expect( screen.queryByText( 'Site name is required.' ) ).not.toBeInTheDocument();
		fireEvent.change( siteName(), { target: { value: ' ' } } );
		expect( screen.queryByText( 'Site name is required.' ) ).not.toBeInTheDocument();
		fireEvent.blur( siteName() );
		expect( siteName() ).toHaveAccessibleDescription( 'Site name is required.' );
		expect( submitButton() ).toBeDisabled();
		fireEvent.focus( siteName() );
		expect( screen.queryByText( 'Site name is required.' ) ).not.toBeInTheDocument();
		expect( siteName() ).not.toHaveAttribute( 'aria-invalid', 'true' );
		expect( submitButton() ).toBeDisabled();
		fireEvent.submit( siteName().closest( 'form' )! );
		expect( onSubmit ).not.toHaveBeenCalled();
		fireEvent.blur( siteName() );
		expect( siteName() ).toHaveAccessibleDescription( 'Site name is required.' );
		fireEvent.focus( siteName() );
		fireEvent.change( siteName(), { target: { value: 'Valid site' } } );
		fireEvent.blur( siteName() );
		expect( screen.queryByText( 'Site name is required.' ) ).not.toBeInTheDocument();
		await waitFor( () => expect( submitButton() ).toBeEnabled() );
	} );

	it( 'opens advanced settings to reveal invalid Blueprint defaults', async () => {
		await renderForm( { initialValues: { name: 'Site', adminEmail: 'not-an-email' } } );
		const control = screen.getByRole( 'button', { name: 'Advanced' } );
		expect( control ).toHaveAttribute( 'aria-expanded', 'true' );
		expect( submitButton() ).toBeDisabled();
		fireEvent.click( control );
		expect( control ).toHaveAttribute( 'aria-expanded', 'false' );
		expect(
			screen.getByText( 'Review the advanced settings to finish creating your site.' )
		).toBeVisible();
		fireEvent.click( control );
		expect( screen.getByRole( 'button', { name: 'Change' } ) ).toHaveAccessibleDescription(
			'Please enter a valid email address.'
		);
		credentials();
		expect( screen.getByLabelText( /Email/ ) ).toHaveAccessibleDescription(
			'Please enter a valid email address.'
		);
		fireEvent.change( screen.getByLabelText( /Email/ ), {
			target: { value: 'owner@example.com' },
		} );
		credentials();
		await waitFor( () => expect( submitButton() ).toBeEnabled() );
	} );

	it( 'keeps credentials and domain edits when popovers close and submits them', async () => {
		const { onSubmit, user } = await renderForm( { initialValues: { name: 'Bakery' } } );
		advanced();
		expect( screen.queryByLabelText( /Username/ ) ).not.toBeInTheDocument();
		await user.click( screen.getByRole( 'button', { name: 'Change' } ) );
		fireEvent.change( screen.getByLabelText( /Username/ ), {
			target: { value: 'baker' },
		} );
		fireEvent.change( screen.getByLabelText( /Password/ ), {
			target: { value: 'my-password' },
		} );
		fireEvent.change( screen.getByLabelText( /Email/ ), {
			target: { value: 'baker@example.com' },
		} );
		await user.keyboard( '{Escape}' );
		await user.click( screen.getByRole( 'button', { name: 'Change' } ) );
		expect( screen.getByLabelText( /Username/ ) ).toHaveValue( 'baker' );
		await user.keyboard( '{Escape}' );
		const https = screen.getByRole( 'switch', { name: 'Enable HTTPS' } );
		expect( https ).toHaveAttribute( 'aria-disabled', 'true' );
		expect( https ).not.toBeChecked();
		fireEvent.change( screen.getByLabelText( 'Domain name' ), {
			target: { value: 'bakery.local' },
		} );
		expect( https ).not.toHaveAttribute( 'aria-disabled', 'true' );
		await user.click( https );
		expect( https ).toBeChecked();
		fireEvent.click( screen.getByRole( 'button', { name: 'Advanced' } ) );
		advanced();
		expect( screen.getByLabelText( 'Domain name' ) ).toHaveValue( 'bakery.local' );
		expect( screen.getByRole( 'switch', { name: 'Enable HTTPS' } ) ).toBeChecked();
		await waitFor( () => expect( submitButton() ).toBeEnabled() );
		fireEvent.click( submitButton() );
		expect( onSubmit ).toHaveBeenCalledWith(
			expect.objectContaining( {
				adminUsername: 'baker',
				adminPassword: 'my-password',
				adminEmail: 'baker@example.com',
				customDomain: 'bakery.local',
				enableHttps: true,
			} )
		);
	} );

	it( 'honors an external submission gate', async () => {
		await renderForm( { initialValues: { name: 'Blocked site' }, isSubmitDisabled: true } );
		await waitFor( () => expect( submitButton() ).toBeDisabled() );
	} );

	it( 'shows an actionable submission error with optional technical details', async () => {
		await renderForm( {
			initialValues: { name: 'Imported site', path: '/sites/imported-site' },
			submitError: {
				title: 'WordPress Studio could not import this backup.',
				message: 'The incomplete site was removed.',
				details: 'CLI command failed',
			},
		} );
		const alert = screen.getByRole( 'alert' );
		expect( alert ).toHaveTextContent( 'WordPress Studio could not import this backup.' );
		expect( alert ).toHaveTextContent( 'The incomplete site was removed.' );
		expect( screen.getByRole( 'button', { name: 'Add site' } ) ).toBeVisible();
		expect( screen.queryByRole( 'button', { name: 'Cancel' } ) ).not.toBeInTheDocument();
		fireEvent.click( screen.getByText( 'View technical details' ) );
		expect( screen.getByText( 'CLI command failed' ) ).toBeVisible();
	} );
} );
