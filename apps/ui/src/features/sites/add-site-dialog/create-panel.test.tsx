import { studioAssistantQuotaSchema } from '@studio/common/lib/studio-assistant-quota';
import { blueprintLibraryResponse, type GalleryEntry } from '@/test/blueprint-library';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deferred } from '@/test/deferred';
import {
	aiSettings,
	createFakeConnector,
	type FakeConnectorInitialState,
} from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import type { Connector, SelectedSiteFolder } from '@/data/core';
import type { AiProviderId } from '@studio/providers';
import type { Blueprint } from '@wp-playground/blueprints';

afterEach( () => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
} );

async function setup(
	state: FakeConnectorInitialState = {},
	overrides: Partial< Connector > = {},
	blueprints: GalleryEntry[] = [
		{
			slug: 'portfolio',
			title: 'Portfolio',
			excerpt: 'A portfolio',
			image: 'https://example.test/portfolio.png',
			playground_url: 'https://example.test/preview',
			blueprint: { steps: [] },
		},
	]
) {
	vi.stubGlobal(
		'fetch',
		vi.fn( async ( url ) => blueprintLibraryResponse( url, blueprints ) )
	);
	const connector = createFakeConnector( state, overrides );
	const view = renderApp( { connector, path: '/?addSite=blank' } );
	const dialog = await screen.findByRole( 'dialog', { name: 'Add a WordPress' } );
	await waitFor( () =>
		expect( within( dialog ).getByRole( 'textbox', { name: 'Site name' } ) ).toHaveAttribute(
			'placeholder',
			'Blue Note'
		)
	);
	return { ...view, dialog };
}

async function backToGallery() {
	fireEvent.click( await screen.findByRole( 'button', { name: /^Back$/ } ) );
	const newTab = await screen.findByRole( 'tab', { name: 'New' } );
	if ( newTab.getAttribute( 'aria-selected' ) !== 'true' ) fireEvent.click( newTab );
}

async function startBlank() {
	await backToGallery();
	fireEvent.click( await screen.findByRole( 'button', { name: 'Start with Blank site' } ) );
	await screen.findByRole( 'heading', { name: 'Set up your WordPress' } );
}

function dropSource( file: File ) {
	fireEvent.drop( screen.getByRole( 'dialog', { name: 'Add a WordPress' } ), {
		dataTransfer: { files: [ file ], types: [ 'Files' ] },
	} );
}

async function uploadBlueprint( blueprint: Blueprint & { meta?: object } ) {
	const contents = JSON.stringify( { meta: { title: 'Network', author: 'Studio' }, ...blueprint } );
	const file = new File( [ contents ], 'blueprint.json', { type: 'application/json' } );
	Object.defineProperty( file, 'text', { value: async () => contents } );
	dropSource( file );
}

async function createSite( dialog: HTMLElement, name = 'Create site' ) {
	const button = within( dialog ).getByRole( 'button', { name } );
	await waitFor( () => expect( button ).toBeEnabled() );
	fireEvent.click( button );
}

describe( 'Add site › blank setup', () => {
	it( 'prefills a linked name and prompt and waits for the Add site button', async () => {
		const connector = createFakeConnector();
		renderApp( { connector, path: '/?addSite=create' } );
		await screen.findByRole( 'dialog', { name: 'Add a WordPress' } );
		act( () => connector.emit( 'onAddSite', { name: 'Web App', prompt: 'Build a web app' } ) );
		const name = await screen.findByRole( 'textbox', { name: 'Site name' } );
		expect( name ).toHaveValue( 'Web App' );
		const input = await screen.findByRole( 'textbox', { name: 'Instructions' } );
		expect( input ).toHaveValue( 'Build a web app' );
		await waitFor( () =>
			expect( screen.getByRole( 'textbox', { name: 'Site folder' } ) ).toHaveValue( 'Web App' )
		);
		expect( connector.createSite ).not.toHaveBeenCalled();
		expect( connector.continueSession ).not.toHaveBeenCalled();
		fireEvent.change( name, { target: { value: 'Recipe Box' } } );
		fireEvent.change( input, { target: { value: 'Build a recipe website' } } );
		await createSite( screen.getByRole( 'dialog', { name: 'Add a WordPress' } ) );
		await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledOnce() );
		expect( connector.createSite ).toHaveBeenCalledExactlyOnceWith(
			expect.objectContaining( { name: 'Recipe Box', flowType: 'ai' } )
		);
		expect( connector.continueSession ).toHaveBeenCalledWith(
			expect.any( String ),
			'Build a recipe website',
			expect.anything()
		);
	} );

	it( 'keeps linked instructions visible and allows adding a blank site after clearing them', async () => {
		const connector = createFakeConnector( { user: null } );
		const { history } = renderApp( { connector, path: '/?addSite=create' } );
		await screen.findByRole( 'dialog', { name: 'Add a WordPress' } );
		act( () => connector.emit( 'onAddSite', { name: 'Web App', prompt: 'Build a web app' } ) );
		expect( await screen.findByRole( 'textbox', { name: 'Site name' } ) ).toHaveValue( 'Web App' );
		const form = screen.getByRole( 'dialog', { name: 'Add a WordPress' } );
		const instructions = within( form ).getByRole( 'textbox', { name: 'Instructions' } );
		expect( instructions ).toHaveValue( 'Build a web app' );
		expect( within( form ).getByRole( 'button', { name: 'Create site' } ) ).toBeDisabled();
		expect( await within( form ).findByRole( 'button', { name: 'Connect' } ) ).toBeVisible();
		fireEvent.submit( instructions.closest( 'form' )! );
		expect( connector.createSite ).not.toHaveBeenCalled();
		fireEvent.change( instructions, { target: { value: '' } } );
		await createSite( form );
		await waitFor( () =>
			expect( history.location.pathname ).toMatch( /^\/sites\/created-.*\/new$/ )
		);
		expect( connector.createSite.mock.calls[ 0 ][ 0 ] ).not.toHaveProperty( 'flowType' );
		expect( connector.createSession ).not.toHaveBeenCalled();
		expect( connector.continueSession ).not.toHaveBeenCalled();
	} );

	it( 'waits for a dropped image before submitting the setup brief', async () => {
		const { connector, dialog } = await setup();
		const download = deferred< Blob >();
		connector.downloadChatImage.mockReturnValueOnce( download.promise );
		fireEvent.change( screen.getByLabelText( 'Site name' ), { target: { value: 'My bakery' } } );
		const instructions = screen.getByRole( 'textbox', { name: 'Instructions' } );
		fireEvent.change( instructions, { target: { value: 'Use this photo' } } );
		const submit = within( dialog ).getByRole( 'button', { name: 'Create site' } );
		await waitFor( () => expect( submit ).toBeEnabled() );

		fireEvent.drop( instructions, {
			dataTransfer: {
				types: [ 'text/uri-list' ],
				files: [],
				getData: ( type: string ) =>
					type === 'text/uri-list' ? 'https://example.test/photo.png' : '',
			},
		} );
		expect( submit ).toBeDisabled();
		expect(
			screen.getByText( 'Attaching file…', { selector: '[role="status"]' } )
		).toBeInTheDocument();
		fireEvent.submit( instructions.closest( 'form' )! );
		expect( connector.createSite ).not.toHaveBeenCalled();

		download.resolve( new Blob( [ 'image' ], { type: 'image/png' } ) );
		expect( await screen.findByRole( 'listitem', { name: /^photo.png,/ } ) ).toBeVisible();
		await createSite( dialog );
		await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledOnce() );
		expect( connector.continueSession.mock.calls[ 0 ].slice( 1, 3 ) ).toEqual( [
			'Use this photo',
			expect.objectContaining( {
				images: [ expect.objectContaining( { mimeType: 'image/png' } ) ],
			} ),
		] );
	} );

	it( 'keeps a queued create waiting for a file added during the folder check', async () => {
		const { connector, dialog } = await setup();
		const folder = deferred< { path: string; isEmpty: boolean; isWordPress: boolean } >();
		const upload = deferred< string >();
		connector.generateProposedSitePath.mockReturnValueOnce( folder.promise );
		connector.getFilePath.mockReturnValueOnce( upload.promise );
		fireEvent.change( screen.getByLabelText( 'Site name' ), { target: { value: 'My bakery' } } );
		await waitFor( () =>
			expect( connector.generateProposedSitePath ).toHaveBeenCalledWith( 'My bakery' )
		);
		await createSite( dialog );
		expect( within( dialog ).getByRole( 'status', { name: 'Creating site' } ) ).toBeInTheDocument();

		fireEvent.change( screen.getByLabelText( 'Upload attachments' ), {
			target: { files: [ new File( [ 'Notes' ], 'notes.txt', { type: 'text/plain' } ) ] },
		} );
		await act( async () =>
			folder.resolve( { path: '/sites/my-bakery', isEmpty: true, isWordPress: false } )
		);
		expect( connector.createSite ).not.toHaveBeenCalled();
		await act( async () => upload.resolve( '/tmp/notes.txt' ) );

		await waitFor( () => expect( connector.createSite ).toHaveBeenCalledOnce() );
		await waitFor( () =>
			expect( connector.continueSession.mock.calls[ 0 ]?.[ 2 ]?.files ).toEqual( [
				expect.objectContaining( { name: 'notes.txt', path: '/tmp/notes.txt' } ),
			] )
		);
	} );

	it( 'stops a queued create when the attachment fails and lets the user retry', async () => {
		const { connector, dialog } = await setup();
		const folder = deferred< { path: string; isEmpty: boolean; isWordPress: boolean } >();
		const upload = deferred< string >();
		connector.generateProposedSitePath.mockReturnValueOnce( folder.promise );
		connector.getFilePath.mockReturnValueOnce( upload.promise );
		const instructions = screen.getByRole( 'textbox', { name: 'Instructions' } );
		fireEvent.change( instructions, { target: { value: 'Use these notes' } } );
		fireEvent.change( screen.getByLabelText( 'Site name' ), { target: { value: 'My bakery' } } );
		await waitFor( () =>
			expect( connector.generateProposedSitePath ).toHaveBeenCalledWith( 'My bakery' )
		);
		await createSite( dialog );
		const attach = () =>
			fireEvent.change( screen.getByLabelText( 'Upload attachments' ), {
				target: { files: [ new File( [ 'Notes' ], 'notes.txt', { type: 'text/plain' } ) ] },
			} );
		attach();
		await act( async () =>
			folder.resolve( { path: '/sites/my-bakery', isEmpty: true, isWordPress: false } )
		);
		await act( async () => upload.reject( new Error( 'Upload failed' ) ) );

		expect( within( dialog ).getByRole( 'alert' ) ).toHaveTextContent(
			'This file could not be attached'
		);
		expect( instructions ).toHaveValue( 'Use these notes' );
		expect( within( dialog ).getByRole( 'button', { name: 'Create site' } ) ).toBeEnabled();
		expect( connector.createSite ).not.toHaveBeenCalled();

		connector.getFilePath.mockResolvedValueOnce( '/tmp/notes.txt' );
		attach();
		await screen.findByText( 'notes.txt' );
		await waitFor( () =>
			expect( within( dialog ).queryByRole( 'alert' ) ).not.toBeInTheDocument()
		);
		await waitFor( () =>
			expect( within( dialog ).getByRole( 'button', { name: 'Create site' } ) ).toBeEnabled()
		);
		expect( connector.createSite ).not.toHaveBeenCalled();
		await createSite( dialog );
		await waitFor( () => expect( connector.createSite ).toHaveBeenCalledOnce() );
		await waitFor( () =>
			expect( connector.continueSession.mock.calls[ 0 ]?.[ 2 ]?.files ).toEqual( [
				expect.objectContaining( { name: 'notes.txt', path: '/tmp/notes.txt' } ),
			] )
		);
	} );

	it( 'shows the selected source after choosing a Blueprint from the gallery', async () => {
		const { connector, dialog } = await setup();
		fireEvent.change( screen.getByLabelText( 'Site name' ), { target: { value: 'My bakery' } } );
		fireEvent.change( screen.getByRole( 'textbox', { name: 'Instructions' } ), {
			target: { value: 'Make this a bakery' },
		} );
		await backToGallery();
		fireEvent.click( await screen.findByRole( 'button', { name: 'View Portfolio' } ) );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Use Blueprint' } ) );
		await screen.findByRole( 'heading', { name: 'Set up your WordPress' } );
		expect(
			within( screen.getByRole( 'group', { name: 'Start from (optional)' } ) ).getByText(
				'Portfolio'
			)
		).toBeVisible();
		expect(
			screen.queryByRole( 'button', { name: 'Start with a Blueprint' } )
		).not.toBeInTheDocument();
		expect( screen.queryByRole( 'region', { name: 'Blueprint cards' } ) ).not.toBeInTheDocument();
		expect( screen.getByLabelText( 'Site name' ) ).toHaveValue( 'My bakery' );
		expect( connector.createSite ).not.toHaveBeenCalled();
		await createSite( dialog );
		await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledOnce() );
		expect( connector.createSite ).toHaveBeenCalledWith(
			expect.objectContaining( {
				name: 'My bakery',
				blueprint: { librarySlug: 'portfolio', blueprint: { steps: [] } },
			} )
		);
		expect( connector.continueSession.mock.calls[ 0 ][ 1 ] ).toBe( 'Make this a bakery' );
	} );

	it( 'keeps the dropped Blueprint when browsing and returning to setup', async () => {
		await setup();
		await uploadBlueprint( { steps: [] } );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Browse Blueprints' } ) );
		expect( await screen.findByRole( 'button', { name: 'View Portfolio' } ) ).toBeVisible();
		fireEvent.click( screen.getByRole( 'button', { name: 'Back' } ) );
		expect( await screen.findByText( 'blueprint.json', { selector: 'span' } ) ).toBeVisible();
	} );

	it( 'allows adding a blank site with no source selected', async () => {
		const { connector, dialog } = await setup( {}, {}, [] );
		expect( within( dialog ).getByRole( 'button', { name: 'Back' } ) ).toBeVisible();
		expect( screen.queryByRole( 'combobox', { name: 'Type' } ) ).not.toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Start with a Blueprint' } )
		).not.toBeInTheDocument();
		expect( screen.queryByRole( 'button', { name: 'Browse all' } ) ).not.toBeInTheDocument();
		expect(
			within( screen.getByRole( 'group', { name: 'Start from (optional)' } ) ).getByRole(
				'button',
				{ name: 'Choose…' }
			)
		).toBeVisible();
		await createSite( dialog );
		await waitFor( () => expect( connector.createSite ).toHaveBeenCalledOnce() );
		expect( connector.createSite.mock.calls[ 0 ][ 0 ] ).not.toHaveProperty( 'blueprint' );
	} );

	it( 'chooses a backup inline and retains the name and AI brief when returning to blank', async () => {
		await setup();
		fireEvent.change( screen.getByLabelText( 'Site name' ), { target: { value: 'My bakery' } } );
		fireEvent.change( screen.getByRole( 'textbox', { name: 'Instructions' } ), {
			target: { value: 'A bakery with a weekly menu' },
		} );
		expect( screen.queryByRole( 'combobox', { name: 'Type' } ) ).not.toBeInTheDocument();
		expect(
			within( screen.getByRole( 'group', { name: 'Start from (optional)' } ) ).getByRole(
				'button',
				{ name: 'Choose…' }
			)
		).toBeVisible();
		expect( screen.getByRole( 'textbox', { name: 'Instructions' } ) ).toBeVisible();
		expect( screen.queryByRole( 'tablist' ) ).not.toBeInTheDocument();
		expect(
			within( screen.getByRole( 'dialog', { name: 'Add a WordPress' } ) ).getByRole( 'button', {
				name: 'Create site',
			} )
		).toBeEnabled();
		fireEvent.change( screen.getByLabelText( 'Choose a Blueprint or backup' ), {
			target: { files: [ new File( [ 'backup' ], 'bakery.wpress' ) ] },
		} );
		expect( await screen.findByText( 'bakery.wpress' ) ).toBeVisible();
		expect(
			screen.queryByRole( 'button', { name: 'Start with a Blueprint' } )
		).not.toBeInTheDocument();
		expect( screen.getByRole( 'textbox', { name: 'Instructions' } ) ).toBeVisible();
		expect( screen.getByLabelText( 'Site name' ) ).toHaveValue( 'My bakery' );
		fireEvent.click( screen.getByRole( 'button', { name: /^Change$/ } ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Start blank' } ) );
		await screen.findByRole( 'button', { name: 'Create site' } );
		expect( screen.getByLabelText( 'Site name' ) ).toHaveValue( 'My bakery' );
		expect( screen.getByRole( 'textbox', { name: 'Instructions' } ) ).toHaveValue(
			'A bakery with a weekly menu'
		);
	} );

	it( 'restores the form and its brief after browsing and selecting a Blueprint', async () => {
		const { connector } = await setup();
		fireEvent.change( screen.getByLabelText( 'Site name' ), { target: { value: 'My portfolio' } } );
		fireEvent.change( screen.getByRole( 'textbox', { name: 'Instructions' } ), {
			target: { value: 'Add my photography projects' },
		} );
		expect( screen.getByRole( 'textbox', { name: 'Instructions' } ) ).toBeVisible();
		await backToGallery();
		fireEvent.click( await screen.findByRole( 'button', { name: 'View Portfolio' } ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Use Blueprint' } ) );
		expect( await screen.findByLabelText( 'Site name' ) ).toHaveValue( 'My portfolio' );
		expect(
			within( screen.getByRole( 'group', { name: 'Start from (optional)' } ) ).getByText(
				'Portfolio'
			)
		).toBeVisible();
		expect( screen.getByRole( 'textbox', { name: 'Instructions' } ) ).toHaveValue(
			'Add my photography projects'
		);
		expect( connector.createSite ).not.toHaveBeenCalled();
		fireEvent.click( await screen.findByRole( 'button', { name: /^Back$/ } ) );
		expect( await screen.findByRole( 'heading', { name: 'Portfolio' } ) ).toBeVisible();
		fireEvent.click( screen.getByRole( 'button', { name: 'Use Blueprint' } ) );
		expect( await screen.findByLabelText( 'Site name' ) ).toHaveValue( 'My portfolio' );
	} );

	it( 'creates the site before handing its initial brief to the chat exactly once', async () => {
		const { connector, dialog } = await setup(
			{
				preferences: {
					pinnedModels: [ 'anthropic:claude-sonnet-5-5' ],
					pinnedModelEfforts: { 'anthropic:claude-sonnet-5-5': 'high' },
				},
			},
			{ getAiSettings: async () => aiSettings( 'anthropic', [ 'anthropic' ] ) }
		);
		fireEvent.change( screen.getByRole( 'textbox', { name: 'Instructions' } ), {
			target: { value: 'Build a bakery site' },
		} );
		await createSite( dialog );
		await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledOnce() );
		expect( connector.continueSession ).toHaveBeenCalledWith(
			expect.any( String ),
			'Build a bakery site',
			expect.anything()
		);
		expect( connector.createSite ).toHaveBeenCalledWith(
			expect.objectContaining( { flowType: 'ai' } )
		);
		expect( connector.createSite.mock.calls[ 0 ][ 0 ] ).not.toHaveProperty( 'prompt' );
		expect( connector.createSite.mock.invocationCallOrder[ 0 ] ).toBeLessThan(
			connector.createSession.mock.invocationCallOrder[ 0 ]
		);
		expect( connector.setSessionProvider ).toHaveBeenCalledWith(
			expect.any( String ),
			'anthropic',
			'claude-sonnet-5-5'
		);
		expect( connector.setSessionThinking ).toHaveBeenCalledWith(
			expect.any( String ),
			'claude-sonnet-5-5',
			'high'
		);
		expect( connector.setSessionThinking.mock.invocationCallOrder[ 0 ] ).toBeLessThan(
			connector.continueSession.mock.invocationCallOrder[ 0 ]
		);
	} );

	it( 'sends the setup brief once after a payment method is added', async () => {
		let hasPaymentMethod = false;
		const { connector, dialog, history } = await setup(
			{},
			{
				getStudioAssistantQuota: async () =>
					studioAssistantQuotaSchema.parse( {
						cost_usage: 0,
						cost_cap: 100,
						has_payment_method: hasPaymentMethod,
					} ),
			}
		);
		fireEvent.change( within( dialog ).getByRole( 'textbox', { name: 'Instructions' } ), {
			target: { value: 'Build a portfolio' },
		} );
		await createSite( dialog );
		await waitFor( () => expect( history.location.pathname ).toMatch( /^\/sessions\// ) );
		expect(
			await screen.findByText( 'Add a payment method to use WordPress.com AI.' )
		).toBeVisible();
		expect( connector.continueSession ).not.toHaveBeenCalled();
		hasPaymentMethod = true;
		fireEvent.focus( window, { relatedTarget: document.body } );
		await waitFor( () =>
			expect( connector.continueSession ).toHaveBeenCalledExactlyOnceWith(
				expect.any( String ),
				'Build a portfolio',
				expect.anything()
			)
		);
	} );

	it( 'keeps the initial brief pending if its provider disconnects before adding the site', async () => {
		const { connector, dialog, history } = await setup();
		fireEvent.change( screen.getByRole( 'textbox', { name: 'Instructions' } ), {
			target: { value: 'Build my portfolio' },
		} );
		const signedInUser = connector.state.user;
		act( () => {
			connector.state.user = null;
			connector.emit( 'onAuthStateChanged' );
		} );
		await waitFor( () =>
			expect(
				within( dialog ).queryByRole( 'textbox', { name: 'Instructions' } )
			).not.toBeInTheDocument()
		);
		await createSite( dialog );
		await waitFor( () => expect( history.location.pathname ).toMatch( /^\/sessions\// ) );
		expect(
			await screen.findByText( 'Connect a provider to build and edit your site.' )
		).toBeVisible();
		expect( connector.continueSession ).not.toHaveBeenCalled();
		act( () => {
			connector.state.user = signedInUser;
			connector.emit( 'onAuthStateChanged' );
		} );
		await waitFor( () =>
			expect( connector.continueSession ).toHaveBeenCalledExactlyOnceWith(
				expect.any( String ),
				'Build my portfolio',
				expect.anything()
			)
		);
	} );

	it( 'hides AI without a connected provider and adds the site without a chat', async () => {
		const { connector, dialog, history } = await setup( { user: null } );
		expect( within( dialog ).getByText( 'Instructions' ) ).not.toBeVisible();
		expect(
			within( dialog ).queryByRole( 'button', { name: 'Connect a provider' } )
		).not.toBeInTheDocument();
		expect(
			within( dialog ).queryByRole( 'textbox', { name: 'Instructions' } )
		).not.toBeInTheDocument();
		expect( within( dialog ).queryByRole( 'button', { name: 'Add' } ) ).not.toBeInTheDocument();
		fireEvent.change( within( dialog ).getByLabelText( 'Site name' ), {
			target: { value: 'Bakery' },
		} );
		await createSite( dialog );
		await waitFor( () =>
			expect( history.location.pathname ).toMatch( /^\/sites\/created-.*\/new$/ )
		);
		expect( connector.createSite.mock.calls[ 0 ][ 0 ] ).not.toHaveProperty( 'flowType' );
		expect( connector.createSession ).not.toHaveBeenCalled();
		expect( connector.continueSession ).not.toHaveBeenCalled();
	} );

	it( 'keeps AI hidden without a provider while offline', async () => {
		vi.spyOn( navigator, 'onLine', 'get' ).mockReturnValue( false );
		const { dialog } = await setup( { user: null } );
		expect( within( dialog ).getByText( 'Instructions' ) ).not.toBeVisible();
		expect(
			within( dialog ).queryByRole( 'textbox', { name: 'Instructions' } )
		).not.toBeInTheDocument();
		expect(
			within( dialog ).queryByRole( 'button', { name: 'Connect a provider' } )
		).not.toBeInTheDocument();
	} );

	it( 'keeps the composer available for a connected provider while offline', async () => {
		vi.spyOn( navigator, 'onLine', 'get' ).mockReturnValue( false );
		const { dialog } = await setup();
		expect(
			await within( dialog ).findByRole( 'textbox', { name: 'Instructions' } )
		).toBeVisible();
		expect(
			within( dialog ).getByText( 'You are offline. Reconnect to send a message.' )
		).toBeVisible();
	} );

	it( 'keeps the site draft and attachments when reconnecting a provider in settings', async () => {
		let signedIn = true;
		let anthropicConnected = false;
		let selected: AiProviderId = 'wpcom';
		const currentSettings = () =>
			aiSettings( selected, [
				...( signedIn ? [ 'wpcom' as const ] : [] ),
				...( anthropicConnected ? [ 'anthropic' as const ] : [] ),
			] );
		const { connector, dialog, history } = await setup(
			{},
			{
				getAiSettings: async () => currentSettings(),
				// Without WordPress.com, the provider connected becomes the default.
				connectProvider: async () => {
					anthropicConnected = true;
					selected = signedIn ? selected : 'anthropic';
					return currentSettings();
				},
				setAiProvider: async ( provider ) => {
					selected = provider;
					return currentSettings();
				},
			}
		);
		fireEvent.change( within( dialog ).getByLabelText( 'Site name' ), {
			target: { value: 'Bakery' },
		} );
		const input = within( dialog ).getByRole( 'textbox', { name: 'Instructions' } );
		fireEvent.change( input, { target: { value: 'Build a seasonal bakery site' } } );
		fireEvent.change( within( dialog ).getByLabelText( 'Upload attachments' ), {
			target: { files: [ new File( [ 'Menu notes' ], 'menu.txt', { type: 'text/plain' } ) ] },
		} );
		await within( dialog ).findByRole( 'listitem', { name: /^menu\.txt/ } );
		expect(
			within( dialog ).queryByRole( 'button', { name: 'Send message' } )
		).not.toBeInTheDocument();
		fireEvent.keyDown( input, { key: 'Enter' } );
		expect( connector.createSite ).not.toHaveBeenCalled();
		act( () => {
			signedIn = false;
			connector.state.user = null;
			connector.emit( 'onAuthStateChanged' );
		} );
		await waitFor( () =>
			expect(
				within( dialog ).queryByRole( 'textbox', { name: 'Instructions' } )
			).not.toBeInTheDocument()
		);
		act( () => history.push( '/?addSite=blank&settings=ai' ) );
		const settings = await screen.findByRole( 'dialog', { name: 'Settings' } );
		fireEvent.click(
			within( within( settings ).getByRole( 'group', { name: 'Anthropic' } ) ).getByRole(
				'button',
				{ name: 'Connect' }
			)
		);
		const connection = await screen.findByRole( 'dialog', { name: 'Connect to Anthropic' } );
		fireEvent.click( within( connection ).getByRole( 'button', { name: 'Use an API key' } ) );
		fireEvent.change( within( connection ).getByLabelText( 'Anthropic API key' ), {
			target: { value: 'sk-test-local' },
		} );
		fireEvent.click( within( connection ).getByRole( 'button', { name: 'Connect' } ) );
		await waitFor( () => expect( connector.connectProvider ).toHaveBeenCalled() );
		await waitFor( () => expect( connection ).not.toBeInTheDocument() );
		fireEvent.click( within( settings ).getByRole( 'button', { name: /Close .*ettings/ } ) );
		const restored = await screen.findByRole( 'dialog', { name: 'Add a WordPress' } );
		expect( within( restored ).getByLabelText( 'Site name' ) ).toHaveValue( 'Bakery' );
		expect( within( restored ).getByRole( 'textbox', { name: 'Instructions' } ) ).toHaveValue(
			'Build a seasonal bakery site'
		);
		expect(
			await within( restored ).findByRole( 'listitem', { name: /^menu\.txt/ } )
		).toBeVisible();
		expect(
			within( restored ).queryByText( 'Connect a provider to build and edit your site.' )
		).not.toBeInTheDocument();
		expect( within( restored ).queryByRole( 'button', { name: 'Model' } ) ).not.toBeInTheDocument();
		await createSite( restored );
		await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledOnce() );
		expect( connector.setSessionProvider ).toHaveBeenCalledWith(
			expect.any( String ),
			'anthropic',
			expect.any( String )
		);
	} );

	it( 'keeps chat recovery through Settings and retries without creating another site or chat', async () => {
		const { connector, dialog } = await setup();
		connector.setSessionProvider.mockRejectedValueOnce( new Error( 'Provider unavailable' ) );
		fireEvent.change( screen.getByRole( 'textbox', { name: 'Instructions' } ), {
			target: { value: 'Build a bakery' },
		} );
		await createSite( dialog );
		expect(
			await screen.findByText( 'Your site was created, but the AI chat could not start.' )
		).toBeVisible();
		act( () => connector.emit( 'onOpenSettings', { settingId: 'ai' } ) );
		const settings = await screen.findByRole( 'dialog', { name: 'Settings' } );
		fireEvent.click( within( settings ).getByRole( 'button', { name: /Close .*ettings/ } ) );
		expect(
			await screen.findByText( 'Your site was created, but the AI chat could not start.' )
		).toBeVisible();
		expect( screen.getByRole( 'button', { name: 'Open site' } ) ).toBeVisible();
		fireEvent.click( screen.getByRole( 'button', { name: 'Try again' } ) );
		await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledOnce() );
		expect( connector.createSite ).toHaveBeenCalledOnce();
		expect( connector.createSession ).toHaveBeenCalledOnce();
	} );

	it( 'leaves the added site intact when going Back after chat setup fails', async () => {
		const { connector, dialog } = await setup();
		connector.createSession.mockRejectedValueOnce( new Error( 'Chat storage unavailable' ) );
		fireEvent.change( screen.getByRole( 'textbox', { name: 'Instructions' } ), {
			target: { value: 'Build a bakery' },
		} );
		await createSite( dialog );
		await screen.findByText( 'Your site was created, but the AI chat could not start.' );
		const close = within( dialog ).getByRole( 'button', { name: 'Back' } );
		await waitFor( () => expect( close ).not.toHaveAttribute( 'aria-disabled', 'true' ) );
		fireEvent.click( close );
		await waitFor( () => expect( dialog ).not.toBeInTheDocument() );
		expect( connector.createSite ).toHaveBeenCalledOnce();
	} );

	it( 'starts AI work only after applying the selected Blueprint', async () => {
		const { connector, dialog } = await setup();
		await uploadBlueprint( {
			steps: [ { step: 'setSiteOptions', options: { blogdescription: 'Starter' } } ],
		} );
		await screen.findByText( 'blueprint.json', { selector: 'span' } );
		fireEvent.change( screen.getByRole( 'textbox', { name: 'Instructions' } ), {
			target: { value: 'Customize this for my bakery' },
		} );
		await createSite( dialog );
		await waitFor( () => expect( connector.continueSession ).toHaveBeenCalledOnce() );
		expect( connector.createSite.mock.calls[ 0 ][ 0 ].blueprint ).toBeDefined();
		expect( connector.continueSession.mock.calls[ 0 ][ 1 ] ).toBe( 'Customize this for my bakery' );
	} );

	it( 'uses the placeholder suggestion when the site name is left empty', async () => {
		const { connector, dialog } = await setup();
		expect( within( dialog ).getByRole( 'textbox', { name: 'Site name' } ) ).toHaveValue( '' );
		await createSite( dialog );
		await waitFor( () =>
			expect( connector.createSite ).toHaveBeenCalledWith(
				expect.objectContaining( { name: 'Blue Note', path: '/sites/Blue Note' } )
			)
		);
	} );

	it( 'switches between blank and uploaded Blueprint setup', async () => {
		const { dialog } = await setup();
		expect(
			within( dialog ).getByRole( 'heading', { name: 'Set up your WordPress' } )
		).toBeVisible();
		await uploadBlueprint( {} );
		expect( await screen.findByText( 'blueprint.json', { selector: 'span' } ) ).toBeVisible();
		expect(
			within( dialog ).getByRole( 'heading', { name: 'Set up your WordPress' } )
		).toBeVisible();
		await startBlank();
		expect( await screen.findByRole( 'heading', { name: 'Set up your WordPress' } ) ).toBeVisible();
	} );

	it( 'submits a blank site and opens its workspace without starting AI work', async () => {
		const { connector, dialog, history } = await setup();
		const name = within( dialog ).getByRole( 'textbox', { name: 'Site name' } );
		fireEvent.change( name, { target: { value: 'My blank site' } } );
		fireEvent.submit( name.closest( 'form' )! );
		await waitFor( () =>
			expect( history.location.pathname ).toMatch( /^\/sites\/created-.*\/new$/ )
		);
		expect( connector.createSite ).toHaveBeenCalledWith(
			expect.objectContaining( { name: 'My blank site' } )
		);
		expect( connector.createSite.mock.calls[ 0 ][ 0 ] ).not.toHaveProperty( 'flowType' );
		expect( connector.continueSession ).not.toHaveBeenCalled();
	} );

	it( 'keeps creation feedback in the footer button and allows dismissal while pending', async () => {
		const { connector, dialog } = await setup();
		connector.createSite.mockReturnValueOnce( new Promise( () => {} ) );
		const button = within( dialog ).getByRole< HTMLButtonElement >( 'button', {
			name: 'Create site',
		} );
		await createSite( dialog );
		await waitFor( () => expect( connector.createSite ).toHaveBeenCalledOnce() );
		expect( button ).toHaveAttribute( 'aria-busy', 'true' );
		expect( within( button ).getByRole( 'status', { name: 'Creating site' } ) ).toBeInTheDocument();
		expect(
			within( dialog ).getByRole( 'button', { name: 'Close Add a WordPress' } )
		).not.toHaveAttribute( 'aria-disabled', 'true' );
		fireEvent.keyDown( document.activeElement!, { key: 'Escape', code: 'Escape' } );
		await waitFor( () => expect( dialog ).not.toBeInTheDocument() );
	} );

	it( 'identifies an uploaded Blueprint by its filename and lets it be removed', async () => {
		await setup();
		await uploadBlueprint( { meta: { title: 'Bakery', author: 'Studio' }, steps: [] } );
		const source = screen.getByRole( 'group', { name: 'Start from (optional)' } );
		expect( await within( source ).findByText( 'blueprint.json' ) ).toBeVisible();
		fireEvent.click( within( source ).getByRole( 'button', { name: 'Remove Blueprint' } ) );
		expect( within( source ).getByRole( 'button', { name: 'Choose…' } ) ).toBeVisible();
		expect( within( source ).queryByText( 'blueprint.json' ) ).not.toBeInTheDocument();
	} );

	it( 'requires a custom domain for a multisite Blueprint', async () => {
		const { dialog } = await setup();
		await uploadBlueprint( { steps: [ { step: 'enableMultisite' } ] } );
		await screen.findByText( 'blueprint.json', { selector: 'span' } );
		const domain = await screen.findByRole( 'textbox', { name: 'Domain name' } );
		expect( domain ).toHaveAccessibleDescription( 'This Blueprint requires a custom domain.' );
		expect( domain ).toHaveValue( 'network.wp.local' );
		fireEvent.change( domain, { target: { value: 'localhost' } } );
		expect( domain ).toBeInvalid();
		expect( within( dialog ).getByRole( 'button', { name: 'Create site' } ) ).toBeDisabled();
		fireEvent.change( domain, { target: { value: 'network.local' } } );
		expect( domain ).toBeValid();
		expect( within( dialog ).getByRole( 'button', { name: 'Create site' } ) ).toBeEnabled();
	} );

	it( 'uses the selected WordPress folder in place and restores the destination on Remove', async () => {
		const { connector, dialog } = await setup();
		const existing = {
			name: 'Bakery',
			path: '/projects/bakery',
			isEmpty: false,
			isWordPress: true,
		};
		connector.selectSiteFolder.mockImplementation( async ( path, options ) =>
			options?.usePath ? { ...existing, path } : existing
		);
		await backToGallery();
		fireEvent.click( screen.getByRole( 'tab', { name: 'Import' } ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Choose file or folder' } ) );
		await within( dialog ).findByText( 'Existing WordPress site' );
		expect( within( dialog ).getByText( 'Bakery' ) ).toBeVisible();
		expect( screen.getByLabelText( 'Site folder' ) ).toHaveValue( '/projects/bakery' );
		expect( screen.getByLabelText( 'Site folder' ) ).toHaveAttribute( 'readonly' );
		expect( screen.getByRole( 'button', { name: 'Change…' } ) ).toBeEnabled();
		connector.selectSiteFolder.mockResolvedValueOnce( {
			...existing,
			name: 'Another',
			path: '/projects/another',
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Change…' } ) );
		await within( dialog ).findByText( 'another' );
		expect( screen.getByLabelText( 'Site folder' ) ).toHaveValue( '/projects/another' );
		fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Remove' } ) );
		await waitFor( () =>
			expect( screen.getByLabelText( 'Site folder' ) ).toHaveAttribute( 'title', '/sites/Bakery' )
		);
		expect( within( dialog ).queryByText( 'Existing WordPress site' ) ).not.toBeInTheDocument();
		expect( within( dialog ).getByRole( 'button', { name: 'Create site' } ) ).toBeEnabled();
		expect( connector.createSite ).not.toHaveBeenCalled();
	} );

	it( 'keeps the selected existing site when Change chooses an empty folder', async () => {
		const { connector } = await setup();
		const existing = {
			name: 'Bakery',
			path: '/projects/bakery',
			isEmpty: false,
			isWordPress: true,
		};
		connector.selectSiteFolder.mockResolvedValue( existing );
		await backToGallery();
		fireEvent.click( screen.getByRole( 'tab', { name: 'Import' } ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Choose file or folder' } ) );
		await screen.findByText( 'Existing WordPress site' );
		connector.selectSiteFolder.mockResolvedValueOnce( {
			name: 'Empty',
			path: '/projects/empty',
			isEmpty: true,
			isWordPress: false,
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Change…' } ) );
		await screen.findByText( 'Choose a folder containing an existing WordPress site.' );
		expect( screen.getByLabelText( 'Site folder' ) ).toHaveValue( existing.path );
		expect( screen.getByText( 'Bakery', { selector: 'span' } ) ).toBeVisible();
		expect( connector.createSite ).not.toHaveBeenCalled();
	} );

	it.each( [ 'Blueprint', 'backup' ] )(
		'uses a fresh folder when going Back and choosing a %s',
		async ( source ) => {
			const { connector, dialog } = await setup();
			const chooseSource = () =>
				fireEvent.click( screen.getByRole( 'button', { name: 'Choose file or folder' } ) );
			connector.selectSiteFolder.mockResolvedValueOnce( {
				name: 'Bakery',
				path: '/projects/bakery',
				isEmpty: false,
				isWordPress: true,
			} );
			await backToGallery();
			fireEvent.click( screen.getByRole( 'tab', { name: 'Import' } ) );
			chooseSource();
			await within( dialog ).findByText( 'Existing WordPress site' );
			expect( screen.getByLabelText( 'Site folder' ) ).toHaveValue( '/projects/bakery' );
			fireEvent.change( screen.getByLabelText( 'Site name' ), {
				target: { value: 'My bakery' },
			} );
			fireEvent.change( screen.getByRole( 'textbox', { name: 'Instructions' } ), {
				target: { value: 'Keep the seasonal menu' },
			} );
			fireEvent.click( screen.getByRole( 'button', { name: /^Back$/ } ) );
			if ( source === 'Blueprint' ) {
				fireEvent.click( screen.getByRole( 'tab', { name: 'New' } ) );
				fireEvent.click( await screen.findByRole( 'button', { name: 'View Portfolio' } ) );
				fireEvent.click( await within( dialog ).findByRole( 'button', { name: 'Use Blueprint' } ) );
			} else {
				const file = { name: 'bakery.wpress', path: '/imports/bakery.wpress' };
				connector.selectSiteFolder.mockResolvedValueOnce( {
					...file,
					file,
					isEmpty: false,
					isWordPress: false,
				} );
				chooseSource();
				await within( dialog ).findByText( 'Site backup' );
			}

			expect( await screen.findByLabelText( 'Site name' ) ).toHaveValue( 'My bakery' );
			expect( screen.getByRole( 'textbox', { name: 'Instructions' } ) ).toHaveValue(
				'Keep the seasonal menu'
			);
			await waitFor( () =>
				expect( screen.getByLabelText( 'Site folder' ) ).toHaveAttribute(
					'title',
					'/sites/My bakery'
				)
			);
			expect( within( dialog ).getByTestId( 'create-site-submit' ) ).toBeEnabled();
		}
	);

	it.each( [
		[ 'bakery.wpress', 'Site backup' ],
		[ 'bakery.xml', 'WordPress export' ],
	] )( 'recognizes a native %s source and retains its destination', async ( name, type ) => {
		const { connector, dialog } = await setup();
		const destination = '/projects/destination';
		connector.selectSiteFolder.mockResolvedValue( {
			name: 'Destination',
			path: destination,
			isEmpty: true,
			isWordPress: false,
		} );
		fireEvent.click( screen.getByRole( 'button', { name: 'Change…' } ) );
		await waitFor( () =>
			expect( screen.getByLabelText( 'Site folder' ) ).toHaveAttribute( 'title', destination )
		);
		connector.selectSiteFolder.mockResolvedValueOnce( {
			name,
			path: '/imports/' + name,
			file: { name, path: '/imports/' + name },
			isEmpty: false,
			isWordPress: false,
		} );
		await backToGallery();
		fireEvent.click( screen.getByRole( 'tab', { name: 'Import' } ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Choose file or folder' } ) );
		await screen.findByText( type );
		expect( screen.getByLabelText( 'Site folder' ) ).toHaveAttribute( 'title', destination );
		await createSite( dialog, 'Add site' );
		await waitFor( () =>
			expect( connector.importSiteFromBackup ).toHaveBeenCalledWith(
				expect.any( String ),
				'/imports/' + name,
				{ suppressTracksEvent: true }
			)
		);
		expect( connector.getFilePath ).not.toHaveBeenCalled();
	} );

	it( 'adds an existing WordPress folder as it is', async () => {
		const { connector, dialog, history } = await setup();
		connector.selectSiteFolder.mockResolvedValueOnce( {
			name: 'Existing',
			path: '/projects/existing',
			isEmpty: false,
			isWordPress: true,
		} );
		fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Change…' } ) );
		await within( dialog ).findByText( 'Existing WordPress site' );
		expect(
			within( dialog ).getByRole( 'heading', { name: 'Set up your WordPress' } )
		).toBeVisible();
		expect( within( dialog ).getByRole( 'textbox', { name: 'Instructions' } ) ).toBeVisible();
		await createSite( dialog, 'Add site' );
		await waitFor( () => expect( history.location.pathname ).toMatch( /^\/sessions\/|\/new$/ ) );
		expect( connector.createSite.mock.calls[ 0 ][ 0 ] ).not.toHaveProperty( 'flowType' );
		expect( connector.continueSession ).not.toHaveBeenCalled();
	} );
	it.each( [ 'blueprint', 'backup' ] )(
		'keeps an existing folder when a %s is selected and blocks adding it',
		async ( source ) => {
			const { connector, dialog } = await setup();
			connector.selectSiteFolder.mockResolvedValue( {
				name: 'Bakery',
				path: '/projects/bakery',
				isEmpty: false,
				isWordPress: true,
			} );
			fireEvent.click( screen.getByRole( 'button', { name: 'Change…' } ) );
			await within( dialog ).findByText( 'Existing WordPress site' );
			if ( source === 'blueprint' ) await uploadBlueprint( { steps: [] } );
			else dropSource( new File( [ 'backup' ], 'bakery.wpress' ) );
			await screen.findByText(
				'Choose an empty folder to use a source. The selected folder already contains a WordPress site.'
			);
			expect( screen.getByLabelText( 'Site folder' ) ).toHaveAttribute(
				'title',
				'/projects/bakery'
			);
			expect(
				within( dialog ).getByRole( 'button', {
					name: source === 'backup' ? 'Add site' : 'Create site',
				} )
			).toBeDisabled();
			expect( connector.createSite ).not.toHaveBeenCalled();
			await startBlank();
			await waitFor( () =>
				expect( within( dialog ).getByRole( 'button', { name: 'Add site' } ) ).toBeEnabled()
			);
			expect( screen.getByLabelText( 'Site folder' ) ).toHaveAttribute(
				'title',
				'/projects/bakery'
			);
			expect( within( dialog ).queryByText( '/projects/bakery' ) ).not.toBeInTheDocument();
		}
	);
	it( 'retains a Blueprint when choosing an empty local folder, including after a name change', async () => {
		const { connector } = await setup();
		await uploadBlueprint( { steps: [] } );
		await screen.findByText( 'blueprint.json', { selector: 'span' } );
		await waitFor( () =>
			expect( screen.getByLabelText( 'Site folder' ) ).toHaveAttribute( 'title', '/sites/Network' )
		);
		connector.selectSiteFolder.mockResolvedValue( {
			name: 'Destination',
			path: '/projects/destination',
			isEmpty: true,
			isWordPress: false,
		} );
		const changeFolder = screen.getByRole( 'button', { name: 'Change…' } );
		await waitFor( () => expect( changeFolder ).toBeEnabled() );
		fireEvent.click( changeFolder );
		await waitFor( () =>
			expect( screen.getByLabelText( 'Site folder' ) ).toHaveAttribute(
				'title',
				'/projects/destination'
			)
		);
		fireEvent.change( screen.getByLabelText( 'Site name' ), { target: { value: 'Renamed site' } } );
		expect( screen.getByLabelText( 'Site folder' ) ).toHaveAttribute(
			'title',
			'/projects/destination'
		);
		expect( screen.getByText( 'blueprint.json', { selector: 'span' } ) ).toBeVisible();
		expect( connector.createSite ).not.toHaveBeenCalled();
	} );

	it( 'accepts a dropped folder through its existing path without opening a picker', async () => {
		const { connector, dialog } = await setup();
		connector.getFilePath.mockResolvedValueOnce( '/projects/bakery' );
		connector.selectSiteFolder.mockResolvedValueOnce( {
			name: 'Bakery',
			path: '/projects/bakery',
			isEmpty: false,
			isWordPress: true,
		} );
		fireEvent.drop( dialog, {
			dataTransfer: {
				files: [ new File( [], 'bakery' ) ],
				types: [ 'Files' ],
				items: [ { webkitGetAsEntry: () => ( { isDirectory: true } ) } ],
			},
		} );
		await waitFor( () =>
			expect( within( dialog ).getByLabelText( 'Site folder' ) ).toHaveAttribute(
				'title',
				'/projects/bakery'
			)
		);
		expect( connector.selectSiteFolder ).toHaveBeenCalledWith( '/projects/bakery', {
			allowSiteFiles: true,
			usePath: true,
		} );
		expect( connector.createSite ).not.toHaveBeenCalled();
	} );
	it( 'discards a folder selection that completes after the dialog closes', async () => {
		const { connector, dialog } = await setup();
		let finishSelection!: ( folder: SelectedSiteFolder ) => void;
		connector.selectSiteFolder.mockReturnValueOnce(
			new Promise( ( resolve ) => {
				finishSelection = resolve;
			} )
		);
		connector.getFilePath.mockResolvedValueOnce( '/tmp/late-blueprint' );
		fireEvent.drop( dialog, {
			dataTransfer: {
				files: [ new File( [], 'late-blueprint' ) ],
				types: [ 'Files' ],
				items: [ { webkitGetAsEntry: () => ( { isDirectory: true } ) } ],
			},
		} );
		await waitFor( () => expect( connector.selectSiteFolder ).toHaveBeenCalled() );
		fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Close Add a WordPress' } ) );
		await waitFor( () => expect( dialog ).not.toBeInTheDocument() );
		await act( async () =>
			finishSelection( {
				name: 'Late Blueprint',
				path: '/tmp/late-blueprint',
				isEmpty: false,
				isWordPress: false,
				blueprint: { steps: [] },
			} )
		);
		expect( connector.createSite ).not.toHaveBeenCalled();
		expect( screen.queryByRole( 'dialog', { name: 'Add a WordPress' } ) ).not.toBeInTheDocument();
	} );
} );
