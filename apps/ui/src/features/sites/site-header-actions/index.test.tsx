import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { requestHeaderPanel } from '@/data/use-open-header-panel';
import { SessionUIProvider } from '@/data/use-session-ui';
import { createFakeConnector, TEST_USER } from '@/test/fake-connector';
import { renderWithProviders } from '@/test/render';
import { SiteHeaderActions, SiteHeaderActionsProvider, SiteHeaderSpace } from './index';
import type { SiteDetails } from '@/data/core';

let siteCount = 0;

async function renderActions( multipleTargets = false, overrides: Partial< SiteDetails > = {} ) {
	const site: SiteDetails = {
		id: `header-site-${ ++siteCount }`,
		name: 'Ada Portfolio',
		path: '/tmp/ada',
		port: 8881,
		running: false,
		phpVersion: '8.3',
		...overrides,
	};
	const connector = createFakeConnector(
		{ sites: [ site ] },
		multipleTargets
			? {
					getRemoteSites: async ( provider ) =>
						provider === 'wpcom'
							? [
									{
										id: 42,
										name: 'Published site',
										url: 'https://published.example.com',
										localSiteId: site.id,
										isStaging: false,
										isPressable: false,
										syncSupport: 'syncable',
										lastPushTimestamp: new Date().toISOString(),
										lastPullTimestamp: null,
									},
							  ]
							: [],
					getSnapshots: async () => [
						{
							atomicSiteId: 123,
							localSiteId: site.id,
							userId: TEST_USER.id,
							url: 'preview.example.com',
							date: Date.now(),
						},
					],
			  }
			: {}
	);
	renderWithProviders(
		<SessionUIProvider>
			<SiteHeaderActionsProvider host="chat">
				<div data-site-header>
					<SiteHeaderSpace />
				</div>
				<SiteHeaderActions site={ site } />
			</SiteHeaderActionsProvider>
		</SessionUIProvider>,
		{ connector }
	);
	await screen.findByRole( 'button', { name: 'Publish…' } );
	return { site, connector };
}

const publishPanelName = /^(Choose a site|Preview details|Publish|Publish somewhere else)$/;

describe( 'SiteHeaderActions', () => {
	it.each( [ false, true ] )(
		'operates the current site from its header (running: %s)',
		async ( running ) => {
			const { site, connector } = await renderActions( false, { running } );
			await userEvent.click(
				screen.getByRole( 'button', { name: running ? 'Stop site' : 'Start site' } )
			);
			await waitFor( () =>
				expect( running ? connector.stopSite : connector.startSite ).toHaveBeenCalledWith( site.id )
			);
		}
	);

	it( 'leaves the sync spinner to Publish while a pull runs', async () => {
		const { site, connector } = await renderActions( false, { running: true } );
		act( () =>
			connector.emit( 'onSyncActivity', {
				siteId: site.id,
				activity: { kind: 'pending', direction: 'pull' },
			} )
		);
		await waitFor( () =>
			expect( screen.getByRole( 'button', { name: 'Publish…' } ) ).toHaveAccessibleDescription(
				'Pulling…'
			)
		);
		const lifecycle = screen.getByRole( 'button', { name: 'Stop site' } );
		expect( lifecycle ).toHaveAttribute( 'aria-disabled', 'true' );
		expect( lifecycle ).not.toHaveAttribute( 'aria-busy' );
	} );

	it( 'shows startup before revealing cancellation on a fresh hover', async () => {
		const { connector } = await renderActions();
		let finishStart!: () => void;
		connector.startSite.mockImplementationOnce(
			() =>
				new Promise< void >( ( resolve ) => {
					finishStart = resolve;
				} )
		);
		const button = screen.getByRole( 'button', { name: 'Start site' } );
		await userEvent.click( button );
		await waitFor( () => expect( button ).toHaveAttribute( 'data-start-clicked' ) );
		expect( button ).toHaveAttribute( 'aria-busy', 'true' );
		fireEvent.pointerLeave( button );
		expect( button ).not.toHaveAttribute( 'data-start-clicked' );
		await act( async () => finishStart() );
	} );

	it( 'cancels a startup from the header and disables repeated stops', async () => {
		const { site, connector } = await renderActions( false, {
			operation: { kind: 'start', pid: 123, cancelRequested: false },
		} );
		let finishStop!: () => void;
		connector.stopSite.mockImplementationOnce(
			() =>
				new Promise< void >( ( resolve ) => {
					finishStop = resolve;
				} )
		);
		const button = screen.getByRole( 'button', { name: 'Stop site' } );
		expect( button ).toHaveAttribute( 'aria-busy', 'true' );
		await userEvent.click( button );
		await waitFor( () => expect( connector.stopSite ).toHaveBeenCalledExactlyOnceWith( site.id ) );
		expect( button ).toHaveAttribute( 'aria-disabled', 'true' );
		await userEvent.click( button );
		expect( connector.stopSite ).toHaveBeenCalledTimes( 1 );
		expect( connector.startSite ).not.toHaveBeenCalled();
		await act( async () => finishStop() );
	} );

	it( 'keeps Publish visible for a stopped site and opens it from the site menu', async () => {
		const { site } = await renderActions();

		expect( screen.queryByRole( 'button', { name: 'Start' } ) ).not.toBeInTheDocument();
		expect( screen.getByRole( 'button', { name: 'Publish…' } ) ).toHaveAttribute(
			'data-variant',
			'neutral'
		);
		expect(
			screen.queryByRole( 'button', { name: 'Choose destination' } )
		).not.toBeInTheDocument();

		act( () => requestHeaderPanel( { panel: 'publish', siteId: site.id, view: 'publish' } ) );

		expect( await screen.findByRole( 'dialog', { name: publishPanelName } ) ).toBeVisible();
	} );

	it( 'opens Publish and returns focus to its fixed header button', async () => {
		await renderActions();
		const actions = userEvent.setup();
		const share = screen.getByRole( 'button', { name: 'Publish…' } );
		await actions.click( share );
		await screen.findByRole( 'dialog' );
		await actions.keyboard( '{Escape}' );
		await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
		await waitFor( () => expect( share ).toHaveFocus() );
	} );

	it( 'keeps the header to one Share button when the site has multiple targets', async () => {
		const { site } = await renderActions( true );
		const actions = userEvent.setup();
		expect(
			screen.queryByRole( 'button', { name: 'Choose destination' } )
		).not.toBeInTheDocument();
		await actions.click( screen.getByRole( 'button', { name: 'Publish…' } ) );
		const panel = await screen.findByRole( 'dialog', { name: publishPanelName } );
		expect(
			await within( panel ).findByRole( 'button', { name: 'Published site' } )
		).toBeVisible();
		expect( within( panel ).getByRole( 'button', { name: 'Preview 1' } ) ).toBeVisible();
		await actions.click( within( panel ).getByRole( 'button', { name: 'Published site' } ) );
		expect(
			within( panel ).getByRole( 'link', { name: 'Open published.example.com' } )
		).toBeVisible();
		act( () => requestHeaderPanel( { panel: 'share', siteId: site.id } ) );
		expect( await within( panel ).findByRole( 'button', { name: 'Preview 1' } ) ).toBeVisible();
		await actions.keyboard( '{Escape}' );
		await waitFor( () =>
			expect( screen.queryByRole( 'dialog', { name: publishPanelName } ) ).not.toBeInTheDocument()
		);
		expect( screen.getByRole( 'button', { name: 'Publish…' } ) ).toBeVisible();
	} );
} );
