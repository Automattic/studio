import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getVisibleToasts, resetAppMessagesForTests, showToast } from '@/data/app-messages';
import { AppToasts, AppUpdateButton } from '@/features/notifications';
import { createFakeConnector } from '@/test/fake-connector';
import { renderWithProviders } from '@/test/render';

const isDescription = ( element: HTMLElement ) =>
	element.dataset.clamped !== undefined || element.dataset.expanded !== undefined;

beforeEach( () => {
	resetAppMessagesForTests();
	vi.stubGlobal( 'CSS', { supports: () => true } );
	vi.spyOn( HTMLElement.prototype, 'clientHeight', 'get' ).mockImplementation( function (
		this: HTMLElement
	) {
		return isDescription( this ) ? 20 : 0;
	} );
	vi.spyOn( HTMLElement.prototype, 'scrollHeight', 'get' ).mockImplementation( function (
		this: HTMLElement
	) {
		return isDescription( this ) ? 40 : 0;
	} );
} );
afterEach( () => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
} );

async function setup() {
	const view = renderWithProviders( <AppToasts /> );
	await screen.findByRole( 'region', { name: 'Notifications' } );
	return view;
}

describe( 'notification details', () => {
	it( 'restores the one-line description when reduced motion skips the transition', async () => {
		const matchMedia = window.matchMedia.bind( window );
		vi.spyOn( window, 'matchMedia' ).mockImplementation( ( query ) => ( {
			...matchMedia( query ),
			matches: query === '(prefers-reduced-motion: reduce)',
		} ) );
		showToast( { title: 'Import failed', description: 'Full error details.' } );
		await setup();
		const disclosure = await screen.findByRole( 'button', {
			name: 'View notification: Import failed',
		} );
		const description = screen.getByText( 'Full error details.' );
		fireEvent.click( disclosure );
		expect( description ).not.toHaveAttribute( 'data-clamped' );
		fireEvent.click( disclosure );
		expect( description ).toHaveAttribute( 'data-clamped' );
	} );

	it( 'promotes a queued toast after the outgoing toast is removed', async () => {
		for ( let i = 1; i <= 4; i++ ) showToast( { id: `notice-${ i }`, title: `Notice ${ i }` } );
		await setup();
		await screen.findByRole( 'dialog', { name: 'Notice 3' } );
		expect( screen.queryByRole( 'dialog', { name: 'Notice 4' } ) ).not.toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'button', { name: 'Dismiss “Notice 3”' } ) );
		expect( await screen.findByRole( 'dialog', { name: 'Notice 4' } ) ).toBeVisible();
		expect( screen.queryByRole( 'dialog', { name: 'Notice 3' } ) ).not.toBeInTheDocument();
	} );
	it( 'toggles notification details with pointer and keyboard input', async () => {
		const onAction = vi.fn( () => new Promise< void >( () => {} ) );
		const title = 'Import needs attention';
		const description = 'Full details about the import.';
		showToast( { title, description, action: { label: 'Retry', onClick: onAction } } );
		const { user } = await setup();
		const disclosure = await screen.findByRole( 'button', {
			name: `View notification: ${ title }`,
		} );
		const card = screen.getByText( title ).closest( '[role="presentation"]' )!;

		await user.click( screen.getByText( title ) );
		expect( disclosure ).toHaveAttribute( 'aria-expanded', 'true' );
		await user.click( screen.getByText( description ) );
		expect( disclosure ).toHaveAttribute( 'aria-expanded', 'false' );
		await user.click( card );
		expect( disclosure ).toHaveAttribute( 'aria-expanded', 'true' );
		act( () => disclosure.focus() );
		await user.keyboard( ' ' );
		expect( disclosure ).toHaveAttribute( 'aria-expanded', 'false' );
		await user.keyboard( '{Enter}' );
		expect( disclosure ).toHaveAttribute( 'aria-expanded', 'true' );

		await user.click( screen.getByRole( 'button', { name: 'Retry' } ) );
		expect( onAction ).toHaveBeenCalledOnce();
		expect( disclosure ).toHaveAttribute( 'aria-expanded', 'true' );
		const dismiss = screen.getByRole( 'button', { name: `Dismiss “${ title }”` } );
		await user.hover( dismiss );
		expect(
			await screen.findByText( 'Dismiss', { selector: '[data-slot="tooltip-content"]' } )
		).toBeVisible();
		await user.click( dismiss );
		expect( disclosure ).toHaveAttribute( 'aria-expanded', 'true' );
		await waitFor( () => expect( card ).not.toBeInTheDocument() );
	} );

	it( 'toggles a toast when swipe capture redirects the click to its container', async () => {
		showToast( { title: 'Import failed', description: 'Full error details.' } );
		await setup();
		const notice = await screen.findByRole( 'dialog', { name: 'Import failed' } );
		Object.assign( notice, { setPointerCapture: () => {} } );
		const title = screen.getByText( 'Import failed' );
		const disclosure = screen.getByRole( 'button', { name: 'View notification: Import failed' } );

		for ( const expanded of [ 'true', 'false' ] ) {
			fireEvent.pointerDown( title, { button: 0, clientX: 50, clientY: 50 } );
			fireEvent.pointerUp( notice, { clientX: 51, clientY: 50 } );
			fireEvent.click( notice, { clientX: 51, clientY: 50, detail: 1 } );
			expect( disclosure ).toHaveAttribute( 'aria-expanded', expanded );
		}
	} );

	it( 'keeps toast details closed after an unfinished swipe returns to its starting point', async () => {
		showToast( { title: 'Import failed', description: 'Full error details.' } );
		await setup();
		const notice = await screen.findByRole( 'dialog', { name: 'Import failed' } );
		Object.assign( notice, { setPointerCapture: () => {} } );
		const disclosure = screen.getByRole( 'button', { name: 'View notification: Import failed' } );

		fireEvent.pointerDown( screen.getByText( 'Import failed' ), {
			button: 0,
			clientX: 50,
			clientY: 50,
		} );
		fireEvent.pointerMove( notice, { clientX: 60, clientY: 50 } );
		fireEvent.pointerMove( notice, { clientX: 50, clientY: 50 } );
		fireEvent.pointerUp( notice, { clientX: 50, clientY: 50 } );
		fireEvent.click( notice, { clientX: 50, clientY: 50, detail: 1 } );

		expect( disclosure ).toHaveAttribute( 'aria-expanded', 'false' );
		expect( notice ).toBeVisible();
	} );

	it( 'keeps expanded notification text selectable', async () => {
		const description = 'Select these error details to copy them.';
		showToast( { title: 'Import failed', description } );
		const { user } = await setup();
		const disclosure = await screen.findByRole( 'button', {
			name: 'View notification: Import failed',
		} );
		await user.click( disclosure );
		const details = screen.getByText( description );
		const selection = document.getSelection()!;
		const range = document.createRange();
		range.selectNodeContents( details );
		selection.removeAllRanges();
		selection.addRange( range );
		try {
			fireEvent.click( details );
			expect( selection.toString() ).toBe( description );
			expect( disclosure ).toHaveAttribute( 'aria-expanded', 'true' );
		} finally {
			selection.removeAllRanges();
		}
	} );

	it( 'shows fully visible descriptions without disclosure controls', async () => {
		vi.spyOn( HTMLElement.prototype, 'scrollHeight', 'get' ).mockReturnValue( 20 );
		showToast( { title: 'Operation failed', description: 'Origin not allowed.', intent: 'error' } );
		await setup();
		expect( await screen.findByText( 'Origin not allowed.' ) ).toBeVisible();
		expect(
			screen.queryByRole( 'button', { name: 'View notification: Operation failed' } )
		).not.toBeInTheDocument();
	} );

	it( 'shows notifications without descriptions as plain text', async () => {
		showToast( { title: 'Saved' } );
		await setup();
		expect( await screen.findByText( 'Saved' ) ).toBeVisible();
		expect(
			screen.queryByRole( 'button', { name: 'View notification: Saved' } )
		).not.toBeInTheDocument();
	} );

	it( 'shows the whole title without a disclosure control', async () => {
		const title = 'A long site name that does not fit on one line';
		showToast( { title } );
		await setup();
		expect( await screen.findByText( title ) ).toBeVisible();
		expect(
			screen.queryByRole( 'button', { name: 'View notification: ' + title } )
		).not.toBeInTheDocument();
	} );

	it.each( [ false, true ] )(
		'keeps the supplied error action available when expanded (primary action: %s)',
		async ( hasAction ) => {
			const title = 'Could not update';
			showToast( {
				title,
				intent: 'error',
				description: 'Update diagnostics',
				action: hasAction ? { label: 'Retry', onClick: vi.fn() } : undefined,
			} );
			await setup();
			const disclosure = await screen.findByRole( 'button', {
				name: `View notification: ${ title }`,
			} );
			fireEvent.click( disclosure );
			expect( screen.queryAllByRole( 'button', { name: 'Retry' } ) ).toHaveLength(
				hasAction ? 1 : 0
			);
			expect( screen.queryByRole( 'button', { name: 'Copy' } ) ).not.toBeInTheDocument();
		}
	);
} );

describe( 'sidebar cards', () => {
	it( 'shows a mount-time update failure once as a notice with its detail and retry action', async () => {
		const connector = createFakeConnector();
		const status = {
			state: 'error' as const,
			reason: 'generic' as const,
			currentVersion: '1.0.0',
			detail: 'The update could not be downloaded.',
		};
		connector.getAppUpdateStatus.mockResolvedValue( status );
		renderWithProviders( <AppToasts />, { connector } );
		await screen.findByText( 'Couldn’t update WordPress Studio' );
		expect( screen.getByText( 'The update could not be downloaded.' ) ).toBeVisible();
		act( () => connector.emit( 'onAppUpdateStatusChanged', { ...status } ) );
		expect( getVisibleToasts().filter( ( notice ) => notice.id === 'app-update' ) ).toHaveLength(
			1
		);
		fireEvent.click( screen.getByRole( 'button', { name: 'Try again' } ) );
		await waitFor( () => expect( connector.checkForAppUpdates ).toHaveBeenCalledOnce() );
		expect( connector.openStudioLogs ).not.toHaveBeenCalled();
	} );

	it( 'replaces a processing update notice in place with a dismissible result', async () => {
		const connector = createFakeConnector();
		connector.getAppUpdateStatus.mockResolvedValue( {
			state: 'downloading',
			currentVersion: '1.0.0',
			newVersion: '1.1.0',
		} );
		const { queryClient } = renderWithProviders(
			<>
				<AppUpdateButton />
				<AppToasts />
			</>,
			{ connector }
		);
		await screen.findByText( 'Downloading version 1.1.0' );
		expect(
			screen.getByRole( 'button', { name: 'Dismiss “Downloading version 1.1.0”' } )
		).toBeVisible();
		expect( getVisibleToasts().find( ( notice ) => notice.id === 'app-update' ) ).toMatchObject( {
			processing: true,
			description: undefined,
			dismissible: true,
		} );
		expect( screen.queryByRole( 'button', { name: 'Update available' } ) ).not.toBeInTheDocument();
		act( () => {
			connector.emit( 'onAppUpdateStatusChanged', {
				state: 'ready',
				currentVersion: '1.0.0',
				newVersion: '1.1.0',
			} );
		} );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Update available' } ) );
		expect( screen.queryByText( 'Downloading version 1.1.0' ) ).not.toBeInTheDocument();
		expect( await screen.findByText( 'Restart to finish updating' ) ).toBeVisible();
		expect(
			screen.getByRole( 'button', { name: 'Dismiss “Restart to finish updating”' } )
		).toBeVisible();
		expect( getVisibleToasts().filter( ( notice ) => notice.id === 'app-update' ) ).toHaveLength(
			1
		);
		expect(
			getVisibleToasts().find( ( notice ) => notice.id === 'app-update' )?.processing
		).not.toBe( true );
		await waitFor( () => expect( connector.installAppUpdate ).toHaveBeenCalledOnce() );

		act( () => {
			queryClient.setQueryData( [ 'app-update-status' ], {
				state: 'error',
				reason: 'generic',
				currentVersion: '1.0.0',
			} );
		} );
		await screen.findByText( 'Couldn’t update WordPress Studio' );
		expect(
			screen.getByRole( 'button', { name: 'Dismiss “Couldn’t update WordPress Studio”' } )
		).toBeVisible();
		const retryButtons = await screen.findAllByRole( 'button', { name: 'Try again' } );
		fireEvent.click( retryButtons[ 0 ] );
		await waitFor( () => expect( connector.checkForAppUpdates ).toHaveBeenCalledOnce() );
	} );

	it( 'restarts to install a downloaded update from its notice', async () => {
		const connector = createFakeConnector();
		connector.getAppUpdateStatus.mockResolvedValue( {
			state: 'downloading',
			currentVersion: '1.0.0',
			newVersion: '1.1.0',
		} );
		renderWithProviders( <AppToasts />, { connector } );
		await screen.findByText( 'Downloading version 1.1.0' );
		act( () =>
			connector.emit( 'onAppUpdateStatusChanged', {
				state: 'ready',
				currentVersion: '1.0.0',
				newVersion: '1.1.0',
			} )
		);
		fireEvent.click( await screen.findByRole( 'button', { name: 'Restart' } ) );
		await waitFor( () => expect( connector.installAppUpdate ).toHaveBeenCalledOnce() );
	} );

	it( 'keeps the update button available after progress is dismissed and restores the failure action', async () => {
		const connector = createFakeConnector(
			{},
			{
				getAppUpdateStatus: async () => ( {
					state: 'downloading',
					currentVersion: '2.0.0',
					newVersion: null,
				} ),
			}
		);
		renderWithProviders(
			<>
				<AppToasts />
				<AppUpdateButton />
			</>,
			{ connector }
		);
		fireEvent.click(
			await screen.findByRole( 'button', { name: 'Dismiss “Downloading update”' } )
		);
		await waitFor( () =>
			expect( screen.queryByText( 'Downloading update' ) ).not.toBeInTheDocument()
		);
		expect( screen.getByRole( 'button', { name: 'Downloading update…' } ) ).toHaveAttribute(
			'aria-busy',
			'true'
		);
		act( () =>
			connector.emit( 'onAppUpdateStatusChanged', {
				state: 'downloading',
				currentVersion: '2.0.0',
				newVersion: '2.1.0',
			} )
		);
		expect( screen.queryByText( 'Downloading version 2.1.0' ) ).not.toBeInTheDocument();
		act( () =>
			connector.emit( 'onAppUpdateStatusChanged', {
				state: 'error',
				currentVersion: '2.0.0',
				reason: 'generic',
			} )
		);
		expect( await screen.findByText( 'Couldn’t update WordPress Studio' ) ).toBeVisible();
		expect( screen.getByRole( 'button', { name: 'Try again' } ) ).toBeVisible();
		expect( screen.getByRole( 'button', { name: 'Download update' } ) ).toBeVisible();
	} );

	it.each( [ 'downloading', 'ready' ] as const )(
		'shows the dismissed %s notice when the user explicitly checks again',
		async ( state ) => {
			const connector = createFakeConnector();
			const downloading = {
				state: 'downloading' as const,
				currentVersion: '2.0.0',
				newVersion: '2.1.0',
			};
			connector.getAppUpdateStatus.mockResolvedValue( downloading );
			renderWithProviders(
				<>
					<AppToasts />
					<AppUpdateButton />
				</>,
				{ connector }
			);
			await screen.findByText( 'Downloading version 2.1.0' );
			if ( state === 'ready' ) {
				act( () => connector.emit( 'onAppUpdateStatusChanged', { ...downloading, state } ) );
			}
			const title = state === 'ready' ? 'Restart to finish updating' : 'Downloading version 2.1.0';
			for ( let attempt = 0; attempt < 2; attempt++ ) {
				fireEvent.click( await screen.findByRole( 'button', { name: `Dismiss “${ title }”` } ) );
				await waitFor( () => expect( screen.queryByText( title ) ).not.toBeInTheDocument() );

				act( () =>
					connector.emit( 'onAppUpdateStatusChanged', {
						...downloading,
						state,
						requested: true,
					} )
				);

				expect( await screen.findByText( title ) ).toBeVisible();
			}
			expect( connector.checkForAppUpdates ).not.toHaveBeenCalled();
			expect( connector.installAppUpdate ).not.toHaveBeenCalled();
		}
	);

	it( 'updates the processing notice when the target version becomes known', async () => {
		const connector = createFakeConnector(
			{},
			{
				getAppUpdateStatus: async () => ( {
					state: 'downloading',
					currentVersion: '2.0.0',
					newVersion: null,
				} ),
			}
		);
		renderWithProviders( <AppToasts />, { connector } );
		expect( await screen.findByText( 'Downloading update' ) ).toBeVisible();
		act( () =>
			connector.emit( 'onAppUpdateStatusChanged', {
				state: 'downloading',
				currentVersion: '2.0.0',
				newVersion: '2.1.0',
			} )
		);
		expect( await screen.findByText( 'Downloading version 2.1.0' ) ).toBeVisible();
		expect( screen.queryByText( 'Downloading update' ) ).not.toBeInTheDocument();
		expect( getVisibleToasts().filter( ( notice ) => notice.id === 'app-update' ) ).toHaveLength(
			1
		);
	} );

	it( 'resolves processing when a later update check finds nothing to download', async () => {
		const connector = createFakeConnector(
			{},
			{
				getAppUpdateStatus: async () => ( {
					state: 'downloading',
					currentVersion: '2.0.0',
					newVersion: null,
				} ),
			}
		);
		renderWithProviders( <AppToasts />, { connector } );
		await screen.findByText( 'Downloading update' );
		act( () =>
			connector.emit( 'onAppUpdateStatusChanged', { state: 'checking', currentVersion: '2.0.0' } )
		);
		expect( await screen.findByText( 'Checking for updates…' ) ).toBeVisible();
		act( () =>
			connector.emit( 'onAppUpdateStatusChanged', { state: 'idle', currentVersion: '2.0.0' } )
		);
		await waitFor( () =>
			expect( screen.queryByText( 'Checking for updates…' ) ).not.toBeInTheDocument()
		);
		expect( screen.queryByText( 'Studio is up to date' ) ).not.toBeInTheDocument();
	} );
} );
