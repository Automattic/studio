import { SITE_EVENTS } from '@studio/common/lib/cli-events';
import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PortConflictError } from '@/data/core/port-conflict';
import { createFakeConnector, makeSite } from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import type { SiteDetails } from '@/data/core';

const site = makeSite( {
	id: 'one',
	name: 'Example',
	path: '/sites/example',
	running: true,
	port: 8881,
} );

function setup( {
	logExists = false,
	sites = [ site ],
	signedIn = true,
	section = 'site',
	colorScheme = 'light',
	wpVersion = '6.9',
	path,
}: {
	logExists?: boolean;
	sites?: SiteDetails[];
	signedIn?: boolean;
	section?: string | null;
	colorScheme?: 'light' | 'dark';
	wpVersion?: string;
	path?: string;
} = {} ) {
	const connector = createFakeConnector(
		{ sites, ...( signedIn ? {} : { user: null } ), preferences: { colorScheme } },
		{
			getWpVersion: async () => wpVersion,
			siteDebugLogExists: async () => logExists,
			getSiteAgentFiles: async ( _siteId, kind ) =>
				kind === 'skills'
					? [
							{
								id: 'studio-cli',
								displayName: 'WordPress Studio CLI',
								description: 'CLI',
								installed: true,
								enabled: true,
							},
					  ]
					: [
							{
								id: 'agents',
								displayName: 'AGENTS.md',
								description: 'Instructions',
								installed: false,
								enabled: false,
							},
					  ],
		}
	);
	connector.updateSite.mockImplementation( async ( updated, _wpVersion, port ) => {
		connector.state.sites = connector.state.sites.map( ( entry ) =>
			entry.id === updated.id ? { ...updated, port: port ?? updated.port } : entry
		);
		connector.emit( 'onSiteEvent', {
			event: SITE_EVENTS.UPDATED,
			siteId: updated.id,
			running: !! updated.running,
		} );
	} );
	const view = renderApp( {
		connector,
		path: path ?? ( section ? `/sites/one?settings=${ section }` : '/sites/one' ),
	} );
	const settingsParam = () => new URLSearchParams( view.history.location.search ).get( 'settings' );
	return { ...view, settingsParam };
}

const siteName = () => screen.findByRole( 'textbox', { name: 'Site name' } );

async function choose( combobox: string, option: string | RegExp ) {
	fireEvent.click( await screen.findByRole( 'combobox', { name: combobox } ) );
	const item = await screen.findByRole( 'option', { name: option } );
	fireEvent.pointerDown( item, { pointerType: 'mouse' } );
	fireEvent.click( item );
}

afterEach( () => vi.unstubAllGlobals() );

describe( 'site settings', () => {
	it( 'shows the new address and validates the local port before saving', async () => {
		const { connector } = setup();
		const port = await screen.findByRole( 'textbox', { name: 'Port' } );
		expect( port ).toHaveValue( String( site.port ) );
		fireEvent.change( port, { target: { value: '443' } } );
		expect( screen.getByRole( 'button', { name: 'Save' } ) ).toBeDisabled();
		expect( port ).toHaveAccessibleDescription( 'Enter a whole number from 1024 to 65535.' );

		fireEvent.change( port, { target: { value: '6000' } } );
		expect( screen.getByRole( 'button', { name: 'Save' } ) ).toBeDisabled();
		expect( port ).toHaveAccessibleDescription(
			'Browsers block this port. Choose a different port.'
		);

		connector.updateSite.mockRejectedValueOnce( new Error( 'Port 9009 is unavailable.' ) );
		fireEvent.change( port, { target: { value: '9009' } } );
		fireEvent.click( screen.getByRole( 'button', { name: 'Save' } ) );
		await waitFor( () =>
			expect( port ).toHaveAccessibleDescription( 'Port 9009 is unavailable.' )
		);

		fireEvent.change( port, { target: { value: '9010' } } );
		expect( port ).toHaveAccessibleDescription(
			'Opens at http://localhost:9010. Saving restarts the site.'
		);
		fireEvent.click( screen.getByRole( 'button', { name: 'Save' } ) );
		await waitFor( () =>
			expect( connector.updateSite ).toHaveBeenCalledWith(
				expect.objectContaining( { id: 'one' } ),
				undefined,
				9010
			)
		);
		expect( connector.startSite ).not.toHaveBeenCalled();
	} );

	it.each( [ 'light', 'dark' ] as const )(
		'opens the affected site’s port setting and retries startup after saving (%s)',
		async ( colorScheme ) => {
			const { connector, settingsParam } = setup( {
				sites: [ { ...site, running: false } ],
				section: null,
				colorScheme,
			} );
			connector.startSite.mockRejectedValueOnce(
				new PortConflictError( 'Port is in use', {
					port: site.port,
					canChangeSitePort: true,
					suggestedPort: 9010,
				} )
			);
			fireEvent.click( await screen.findByRole( 'button', { name: 'Start Example' } ) );
			fireEvent.click( await screen.findByRole( 'button', { name: 'Change port…' } ) );
			const port = await screen.findByRole( 'textbox', { name: 'Port' } );
			await waitFor( () => expect( port ).toHaveFocus() );
			expect( port ).toHaveValue( '9010' );
			expect( port ).toHaveAccessibleDescription(
				'Opens at http://localhost:9010. Saving tries to start the site again.'
			);
			expect( connector.updateSite ).not.toHaveBeenCalled();

			fireEvent.click( screen.getByRole( 'button', { name: 'Save' } ) );
			await waitFor( () => expect( connector.startSite ).toHaveBeenCalledTimes( 2 ) );
			expect( connector.state.sites[ 0 ].port ).toBe( 9010 );
			expect( connector.closePortHolder ).not.toHaveBeenCalled();
			await waitFor( () => expect( settingsParam() ).toBeNull() );
		}
	);

	it.each( [ 'light', 'dark' ] as const )(
		'closes recovery when its site is gone without editing the remaining site (%s)',
		async ( colorScheme ) => {
			const { connector, settingsParam } = setup( {
				colorScheme,
				path: '/sites/one?settings=site&settingsSite=deleted&settingsPortRecovery=9010',
			} );
			expect( await screen.findByText( 'This site is no longer available' ) ).toBeVisible();
			await waitFor( () => expect( settingsParam() ).toBeNull() );
			expect( screen.queryByRole( 'textbox', { name: 'Port' } ) ).not.toBeInTheDocument();
			expect( connector.updateSite ).not.toHaveBeenCalled();
		}
	);

	it.each( [ 'light', 'dark' ] as const )(
		'shows the account prompt only in App settings (%s)',
		async ( colorScheme ) => {
			vi.stubGlobal( 'IntersectionObserver', undefined );
			const { connector } = setup( { signedIn: false, colorScheme } );
			await siteName();
			expect(
				screen.queryByRole( 'button', { name: 'Log in or create account' } )
			).not.toBeInTheDocument();
			fireEvent.click( screen.getByRole( 'tab', { name: 'App' } ) );
			await screen.findByRole( 'button', { name: 'Log in or create account' } );
			await waitFor( () =>
				expect(
					connector.trackEvent.mock.calls.filter(
						( [ name, props ] ) =>
							name === TRACKS_EVENTS.ACCOUNT_PROMPT_VIEWED &&
							props?.placement === 'settings_account'
					)
				).toHaveLength( 1 )
			);
		}
	);
	it( 'shows header actions only while there are unsaved changes', async () => {
		setup();
		const name = await siteName();
		const header = screen
			.getByRole( 'tabpanel' )
			.querySelector< HTMLElement >( '[data-slot="panel-header"]' )!;
		expect( screen.queryByRole( 'button', { name: 'Save' } ) ).not.toBeInTheDocument();
		fireEvent.change( name, { target: { value: 'Edited' } } );
		expect( within( header ).getByRole( 'button', { name: 'Discard' } ) ).toBeVisible();
		expect( within( header ).getByRole( 'button', { name: 'Save' } ) ).toBeEnabled();
		fireEvent.change( name, { target: { value: site.name } } );
		expect( screen.queryByRole( 'button', { name: 'Save' } ) ).not.toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'tab', { name: 'Skills' } ) );
		await screen.findByText( 'WordPress Studio CLI' );
		expect( screen.queryByRole( 'button', { name: 'Save' } ) ).not.toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'tab', { name: 'Instructions' } ) );
		await screen.findByText( 'AGENTS.md' );
		expect( screen.queryByRole( 'button', { name: 'Save' } ) ).not.toBeInTheDocument();
	} );

	it( 'releases a confirmed edit and preserves independent edits on later refreshes', async () => {
		const { connector } = setup();
		const name = await siteName();
		const refreshName = ( value: string ) => {
			connector.state.sites = [ { ...site, name: value, path: '/sites/' + value } ];
			connector.emit( 'onSiteEvent', {
				event: SITE_EVENTS.UPDATED,
				siteId: site.id,
				running: true,
			} );
		};
		fireEvent.change( name, { target: { value: 'First rename' } } );
		expect( screen.getByRole( 'button', { name: 'Save' } ) ).toBeVisible();
		const email = screen.getByRole( 'textbox', { name: 'Email' } );
		fireEvent.change( email, { target: { value: 'new@example.com' } } );
		refreshName( 'First rename' );
		await waitFor( () =>
			expect( screen.getByRole( 'textbox', { name: 'Site folder' } ) ).toHaveValue(
				'/sites/First rename'
			)
		);
		refreshName( 'Second rename' );
		await waitFor( () => expect( name ).toHaveValue( 'Second rename' ) );
		expect( email ).toHaveValue( 'new@example.com' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Save' } ) );
		await waitFor( () =>
			expect( connector.updateSite ).toHaveBeenCalledWith(
				expect.objectContaining( { name: 'Second rename', adminEmail: 'new@example.com' } ),
				undefined
			)
		);
	} );

	it( 'navigates from sidebar search to PHP version and saves the change', async () => {
		const { connector } = setup();
		await siteName();
		const search = screen.getByRole( 'combobox', { name: 'Search settings' } );
		fireEvent.change( search, { target: { value: 'PHP version' } } );
		expect( screen.queryByRole( 'combobox', { name: 'PHP version' } ) ).not.toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'option', { name: 'PHP version' } ) );
		await choose( 'PHP version', '8.4' );
		expect( search ).toBeEnabled();
		fireEvent.click( screen.getByRole( 'button', { name: 'Save' } ) );
		await waitFor( () =>
			expect( connector.updateSite ).toHaveBeenCalledWith(
				expect.objectContaining( { id: 'one', phpVersion: '8.4' } ),
				undefined
			)
		);
	} );

	it( 'allows switching to Studio with unsaved site edits', async () => {
		const { connector, settingsParam } = setup();
		fireEvent.change( await siteName(), { target: { value: 'Edited' } } );
		fireEvent.click( screen.getByRole( 'tab', { name: 'App' } ) );
		await waitFor( () => expect( settingsParam() ).toBe( 'general' ) );
		expect( connector.updateSite ).not.toHaveBeenCalled();
		expect( screen.getAllByRole( 'dialog' ) ).toHaveLength( 1 );
	} );

	it.each( [ false, true ] )(
		'preserves unsaved site edits and their close warning after visiting Skills (skill draft: %s)',
		async ( withSkillDraft ) => {
			const { connector, settingsParam } = setup();
			fireEvent.change( await siteName(), { target: { value: 'Edited' } } );
			fireEvent.click( screen.getByRole( 'tab', { name: 'Skills' } ) );
			const addSkill = await screen.findByRole( 'button', { name: 'Add skill' } );
			if ( withSkillDraft ) {
				fireEvent.click( addSkill );
				fireEvent.change( await screen.findByRole( 'textbox', { name: 'Name' } ), {
					target: { value: 'Draft skill' },
				} );
			}
			fireEvent.click( screen.getByRole( 'tab', { name: 'General' } ) );
			if ( withSkillDraft ) {
				const confirm = await screen.findByRole( 'alertdialog', { name: 'Discard changes?' } );
				fireEvent.click( within( confirm ).getByRole( 'button', { name: 'Discard changes' } ) );
			}
			await waitFor( () => expect( settingsParam() ).toBe( 'site' ) );
			expect( await siteName() ).toHaveValue( 'Edited' );
			fireEvent.click( screen.getByRole( 'button', { name: 'Close settings' } ) );
			expect(
				await screen.findByRole( 'alertdialog', { name: 'Discard changes?' } )
			).toBeVisible();
			expect( connector.updateSite ).not.toHaveBeenCalled();
		}
	);

	it( 'keeps the version selector enabled and turns automatic updates off when a version is chosen', async () => {
		setup( { sites: [ { ...site, isWpAutoUpdating: false } ] } );
		await siteName();
		const selector = screen.getByRole( 'combobox', { name: 'WordPress version' } );
		await waitFor( () => expect( selector ).toHaveTextContent( '6.9' ) );
		expect( selector ).toBeEnabled();
		await choose( 'WordPress version', /^Latest/ );
		expect( selector ).toBeEnabled();
		expect( selector ).toHaveTextContent( 'Latest (automatic)' );
		expect( selector ).not.toHaveAttribute( 'data-placeholder' );
		await choose( 'WordPress version', '6.9' );
		expect( selector ).toHaveTextContent( '6.9' );
		await choose( 'WordPress version', /^Latest/ );
		expect( selector ).toHaveTextContent( 'Latest (automatic)' );
	} );

	it( 'saves Latest as automatic updates rather than a pinned version', async () => {
		const { connector } = setup( { sites: [ { ...site, isWpAutoUpdating: false } ] } );
		await siteName();
		const selector = screen.getByRole( 'combobox', { name: 'WordPress version' } );
		await choose( 'WordPress version', /^Latest/ );
		expect( selector ).toHaveTextContent( 'Latest (automatic)' );
		expect( selector ).not.toHaveAttribute( 'data-placeholder' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Save' } ) );
		await waitFor( () =>
			expect( connector.updateSite ).toHaveBeenCalledWith(
				expect.objectContaining( { id: 'one', isWpAutoUpdating: true } ),
				'latest'
			)
		);
	} );

	it( 'keeps an unreadable pinned version pinned when saving unrelated edits', async () => {
		const { connector } = setup( {
			sites: [ { ...site, isWpAutoUpdating: false } ],
			wpVersion: '-',
		} );
		fireEvent.change( await siteName(), { target: { value: 'Renamed' } } );
		const selector = screen.getByRole( 'combobox', { name: 'WordPress version' } );
		await waitFor( () => expect( selector ).toHaveTextContent( 'Unknown version' ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Save' } ) );
		await waitFor( () =>
			expect( connector.updateSite ).toHaveBeenCalledWith(
				expect.objectContaining( { name: 'Renamed', isWpAutoUpdating: false } ),
				undefined
			)
		);
	} );

	it( 'copies the current credential values including a hidden password', async () => {
		const { connector } = setup();
		await siteName();
		expect( screen.getByRole( 'textbox', { name: 'Username' } ) ).toBeInTheDocument();
		expect(
			screen.queryByRole( 'tab', { name: /^WordPress credentials/ } )
		).not.toBeInTheDocument();
		for ( const [ field, label, value ] of [
			[ 'Username', 'Copy admin username', 'new-admin' ],
			[ 'Password', 'Copy admin password', 'secret-value' ],
			[ 'Email', 'Copy admin email', 'new@example.com' ],
		] ) {
			fireEvent.change( screen.getByLabelText( field, { selector: 'input' } ), {
				target: { value },
			} );
			const button = screen.getByRole( 'button', { name: label } );
			await waitFor( () => expect( button ).toBeEnabled() );
			fireEvent.click( button );
			await waitFor( () => expect( connector.copyText ).toHaveBeenCalledWith( value ) );
			await waitFor( () =>
				expect( within( button.parentElement! ).getByRole( 'status' ) ).toHaveTextContent(
					'Copied'
				)
			);
		}
	} );

	it( 'opens the read-only site folder without changing the site', async () => {
		const { connector } = setup();
		await siteName();
		expect( screen.getByRole( 'textbox', { name: 'Site folder' } ) ).toHaveAttribute( 'readonly' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Open folder' } ) );
		await waitFor( () =>
			expect( connector.openSiteFolder ).toHaveBeenCalledExactlyOnceWith( 'one' )
		);
		expect( connector.updateSite ).not.toHaveBeenCalled();
		expect( screen.queryByRole( 'button', { name: 'Copy local path' } ) ).not.toBeInTheDocument();
		expect( screen.queryByRole( 'button', { name: 'Copy site name' } ) ).not.toBeInTheDocument();
	} );

	it.each( [
		[ 'Site name', '', 'Site name is required.' ],
		[ 'Username', '', 'Admin username cannot be empty.' ],
		[
			'Username',
			'invalid user',
			'Username can only contain letters, numbers, and _.@- characters.',
		],
		[ 'Username', 'a'.repeat( 61 ), 'Username must be 60 characters or fewer.' ],
		[ 'Password', '', 'Admin password is required.' ],
		[ 'Email', '', 'Admin email cannot be empty.' ],
		[ 'Email', 'invalid', 'Please enter a valid email address.' ],
	] )( 'replaces the %s description with its validation error', async ( label, value, message ) => {
		setup();
		await siteName();
		const input = screen.getByLabelText( label, { selector: 'input' } );
		const help = input.getAttribute( 'aria-describedby' )
			? document.getElementById( input.getAttribute( 'aria-describedby' )! )?.textContent ?? ''
			: '';
		const initialValue = ( input as HTMLInputElement ).value;
		fireEvent.change( input, { target: { value } } );
		expect( input ).toHaveAttribute( 'aria-invalid', 'true' );
		expect( input ).toHaveAccessibleDescription( message );
		const description = document.getElementById( input.getAttribute( 'aria-describedby' )! )!;
		expect( within( description ).getByRole( 'alert' ) ).toHaveTextContent( message );
		if ( help )
			expect( within( description ).getByText( help ) ).toHaveAttribute( 'aria-hidden', 'true' );
		expect( screen.getByRole( 'button', { name: /^Save$/ } ) ).toBeDisabled();
		fireEvent.change( input, { target: { value: initialValue } } );
		expect( input ).not.toHaveAttribute( 'aria-invalid' );
		expect( input ).toHaveAccessibleDescription( help );
		expect( within( description ).queryByRole( 'alert' ) ).not.toBeInTheDocument();
	} );

	it( 'replaces the domain description and restores it after correcting the address', async () => {
		setup();
		await siteName();
		fireEvent.click( screen.getByRole( 'switch', { name: 'Use custom domain' } ) );
		const input = screen.getByRole( 'textbox', { name: 'Domain' } );
		fireEvent.change( input, { target: { value: 'invalid' } } );
		expect( screen.getByText( 'Please enter a valid domain name' ) ).toBeVisible();
		expect( input ).toHaveAttribute( 'aria-invalid', 'true' );
		fireEvent.change( input, { target: { value: 'example.local' } } );
		expect( input ).not.toHaveAttribute( 'aria-invalid' );
	} );

	it( 'reveals and hides the password using its input button', async () => {
		setup();
		await siteName();
		const password = screen.getByLabelText( 'Password', { selector: 'input' } );
		expect( password ).toHaveAttribute( 'type', 'password' );
		const show = screen.getByRole( 'button', { name: 'Show password' } );
		expect( password.parentElement ).toContainElement( show );
		fireEvent.click( show );
		expect( password ).toHaveAttribute( 'type', 'text' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Hide password' } ) );
		expect( password ).toHaveAttribute( 'type', 'password' );
	} );

	it( 'opens an existing log inline even when logging is disabled', async () => {
		const { connector } = setup( { logExists: true, section: 'debugging' } );
		expect( await screen.findByRole( 'switch', { name: 'Debug log' } ) ).not.toBeChecked();
		const link = await screen.findByRole( 'button', { name: 'Open logs' } );
		expect( link.closest( '[data-settings-row]' ) ).toHaveTextContent(
			'Write PHP errors to wp-content/debug.log.'
		);
		fireEvent.click( link );
		await waitFor( () => expect( connector.openSiteDebugLog ).toHaveBeenCalledWith( 'one' ) );
	} );

	it( 'keeps the filename as plain text when no log exists', async () => {
		const { connector } = setup( { section: 'debugging' } );
		await waitFor( () =>
			expect( screen.getByText( 'Write PHP errors to wp-content/debug.log.' ) ).toBeInTheDocument()
		);
		await waitFor( () => expect( connector.siteDebugLogExists ).toHaveBeenCalled() );
		expect( screen.queryByRole( 'button', { name: 'Open logs' } ) ).not.toBeInTheDocument();
	} );

	it( 'opens the official documentation for each debugging setting', async () => {
		const { connector } = setup( { section: 'debugging' } );
		await screen.findByRole( 'switch', { name: 'Xdebug' } );
		for ( const button of screen.getAllByRole( 'button', { name: 'Learn more' } ) ) {
			fireEvent.click( button );
		}
		for ( const url of [
			'https://developer.wordpress.org/reference/functions/wp_get_environment_type/',
			'https://wordpress.studio/docs/xdebug/',
			'https://developer.wordpress.org/advanced-administration/debug/debug-wordpress/#wp_debug_display',
			'https://developer.wordpress.org/advanced-administration/debug/debug-wordpress/#script_debug',
		] ) {
			expect( connector.openExternalUrl ).toHaveBeenCalledWith( url );
		}
	} );

	it( 'preserves edits across sections and supports subsequent saves', async () => {
		const { connector, settingsParam } = setup();
		fireEvent.change( await siteName(), { target: { value: 'Renamed' } } );
		fireEvent.click( screen.getByRole( 'tab', { name: 'Development' } ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Save' } ) );
		await waitFor( () =>
			expect( connector.updateSite ).toHaveBeenCalledWith(
				expect.objectContaining( { name: 'Renamed' } ),
				undefined
			)
		);
		await waitFor( () =>
			expect( screen.queryByRole( 'button', { name: 'Save' } ) ).not.toBeInTheDocument()
		);
		fireEvent.click( await screen.findByRole( 'switch', { name: 'Debug log' } ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Save' } ) );
		await waitFor( () => expect( connector.updateSite ).toHaveBeenCalledTimes( 2 ) );
		await waitFor( () =>
			expect( screen.queryByRole( 'button', { name: 'Save' } ) ).not.toBeInTheDocument()
		);
		expect( settingsParam() ).toBe( 'development' );
	} );

	it( 'cancels pending navigation when editing continues', async () => {
		const { connector, settingsParam } = setup();
		const name = await siteName();
		fireEvent.change( name, { target: { value: 'First edit' } } );
		fireEvent.click( screen.getByRole( 'button', { name: 'Close settings' } ) );
		expect( screen.getByRole( 'alertdialog', { name: 'Discard changes?' } ) ).toBeVisible();
		fireEvent.click( screen.getByRole( 'button', { name: 'Cancel' } ) );
		expect( name ).toHaveValue( 'First edit' );
		fireEvent.input( name, { target: { value: 'Continued edit' } } );
		fireEvent.change( name, { target: { value: 'Continued edit' } } );
		fireEvent.click( screen.getByRole( 'button', { name: 'Save' } ) );
		await waitFor( () => expect( connector.updateSite ).toHaveBeenCalledOnce() );
		await waitFor( () =>
			expect( screen.queryByRole( 'button', { name: 'Save' } ) ).not.toBeInTheDocument()
		);
		expect( settingsParam() ).toBe( 'site' );
	} );

	it( 'retains the draft on a failed save', async () => {
		const { connector, settingsParam } = setup();
		connector.updateSite.mockRejectedValue( new Error( 'Unable to update site' ) );
		fireEvent.change( await siteName(), { target: { value: 'Keep this' } } );
		fireEvent.click( screen.getByRole( 'button', { name: 'Save' } ) );
		expect( await screen.findByText( 'Unable to update site' ) ).toBeVisible();
		expect( screen.getByRole( 'textbox', { name: 'Site name' } ) ).toHaveValue( 'Keep this' );
		expect( settingsParam() ).toBe( 'site' );
	} );

	it( 'discards invalid edits before returning to Studio', async () => {
		const { connector } = setup();
		fireEvent.change( await siteName(), { target: { value: '' } } );
		fireEvent.click( screen.getByRole( 'button', { name: 'Close settings' } ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Discard changes' } ) );
		await waitFor( () =>
			expect( screen.queryByRole( 'dialog', { name: 'Settings' } ) ).not.toBeInTheDocument()
		);
		expect( connector.updateSite ).not.toHaveBeenCalled();
	} );

	it( 'installs site-specific files immediately without saving the draft', async () => {
		const { connector } = setup();
		await siteName();
		fireEvent.click( screen.getByRole( 'tab', { name: 'Instructions' } ) );
		await screen.findByText( 'AGENTS.md' );
		fireEvent.click( screen.getByRole( 'switch', { name: 'AGENTS.md' } ) );
		await waitFor( () =>
			expect( connector.setSiteAgentFileEnabled ).toHaveBeenCalledWith(
				'one',
				'instructions',
				'agents',
				true
			)
		);
		expect( connector.updateSite ).not.toHaveBeenCalled();
	} );

	it( 'locks the form while another site operation runs', async () => {
		setup( { sites: [ { ...site, operation: { pid: 1, kind: 'export' } } ] } );
		expect(
			await screen.findByText(
				'Wait for the current site operation to finish before changing settings.'
			)
		).toBeVisible();
		expect( await siteName() ).toBeDisabled();
	} );

	it.each( [ 'light', 'dark' ] as const )(
		'lets sites enable and disable Xdebug independently (%s)',
		async ( colorScheme ) => {
			const { connector } = setup( {
				section: 'debugging',
				colorScheme,
				sites: [ site, makeSite( { id: 'two', name: 'Other Site', enableXdebug: true } ) ],
			} );
			const xdebug = await screen.findByRole( 'switch', { name: 'Xdebug' } );
			expect( xdebug ).not.toHaveAttribute( 'data-disabled' );
			for ( const enabled of [ true, false ] ) {
				fireEvent.click( await screen.findByRole( 'switch', { name: 'Xdebug' } ) );
				fireEvent.click( await screen.findByRole( 'button', { name: 'Save' } ) );
				await waitFor( () => {
					expect( connector.state.sites[ 0 ].enableXdebug ).toBe( enabled );
					expect( connector.state.sites[ 1 ].enableXdebug ).toBe( true );
				} );
			}
		}
	);

	it( 'keeps an unsupported PHP version listed with the version that runs instead', async () => {
		setup( { section: 'php', sites: [ { ...site, phpVersion: '7.4' } ] } );
		const version = await screen.findByRole( 'combobox', { name: 'PHP version' } );
		expect( version ).toHaveTextContent( '7.4' );
		expect( version ).toHaveAccessibleDescription( 'This site will use PHP 8.2.' );
	} );

	it( 'pins the installed version when automatic updates are turned off', async () => {
		const { connector } = setup( { sites: [ { ...site, isWpAutoUpdating: true } ] } );
		await siteName();
		const selector = screen.getByRole( 'combobox', { name: 'WordPress version' } );
		await waitFor( () => expect( selector ).toHaveTextContent( 'Latest (automatic)' ) );
		await choose( 'WordPress version', '6.9' );
		expect( selector ).toHaveTextContent( '6.9' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Save' } ) );
		await waitFor( () =>
			expect( connector.updateSite ).toHaveBeenCalledWith(
				expect.objectContaining( { isWpAutoUpdating: false } ),
				'6.9'
			)
		);
	} );

	it( 'rejects a custom domain another site already uses', async () => {
		setup( { sites: [ site, makeSite( { id: 'two', customDomain: 'taken.wp.local' } ) ] } );
		fireEvent.change( await siteName(), { target: { value: 'Taken' } } );
		fireEvent.click( screen.getByRole( 'switch', { name: 'Use custom domain' } ) );
		const domain = screen.getByRole( 'textbox', { name: 'Domain' } );
		expect( domain ).toHaveValue( 'taken.wp.local' );
		expect( domain ).toHaveAttribute( 'aria-invalid', 'true' );
		expect( screen.getByRole( 'button', { name: 'Save' } ) ).toBeDisabled();
	} );
} );
