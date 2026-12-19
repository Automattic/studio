import { getVisibleToasts } from '@/data/app-messages';
import { deferred } from '@/test/deferred';
import { DAY_MS } from '@studio/common/constants';
import { SNAPSHOT_EVENTS } from '@studio/common/lib/cli-events';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { PublishButton } from '@/features/site-delivery';
import { createFakeConnector, makeSite } from '@/test/fake-connector';
import { renderWithProviders } from '@/test/render';
import { SharingPanel } from './sharing-panel';
import type { Connector, Snapshot } from '@/data/core';

function setup(
	showShare = false,
	initialSnapshots?: Snapshot[],
	overrides: Partial< Connector > = {}
) {
	const snapshots: Snapshot[] = initialSnapshots ?? [
		{
			atomicSiteId: 1,
			localSiteId: 'one',
			userId: 1,
			name: 'First site',
			url: 'one.example.com',
			date: Date.now(),
		},
		{
			atomicSiteId: 2,
			localSiteId: 'two',
			userId: 1,
			name: 'Second site',
			url: 'two.example.com',
			date: Date.now() - 8 * DAY_MS,
		},
		{
			atomicSiteId: 3,
			localSiteId: 'one',
			userId: 2,
			url: 'private.example.com',
			date: Date.now(),
		},
	];
	const connector = createFakeConnector(
		{},
		{
			getSnapshots: async () => snapshots,
			getSnapshotUsage: async () => ( { siteCount: 10, siteLimit: 10 } ) as never,
			publishPreviewSite: async () => ( { url: 'https://one.example.com' } ),
			...overrides,
		}
	);
	renderWithProviders(
		<>
			<div data-testid="settings-previews">
				<SharingPanel />
			</div>
			{ showShare ? (
				<PublishButton site={ makeSite( { id: 'one', name: 'First site' } ) } />
			) : null }
		</>,
		{ connector }
	);
	return { connector };
}

it( 'lists previews across sites, excludes other accounts and reports account-wide usage', async () => {
	const { connector } = setup();
	expect( await screen.findByText( '10 of 10 active preview sites' ) ).toBeVisible();
	const live = screen.getByRole( 'group', { name: 'Live previews' } );
	expect( live ).toBeVisible();
	expect( screen.queryByText( 'two.example.com' ) ).not.toBeInTheDocument();
	const disclosure = screen.getByRole( 'button', { name: 'Show expired previews (1)' } );
	expect( disclosure ).toHaveAttribute( 'aria-expanded', 'false' );
	fireEvent.click( disclosure );
	expect( await screen.findByRole( 'group', { name: 'Expired previews' } ) ).toBeVisible();
	expect( screen.getByText( 'two.example.com' ) ).toBeVisible();
	expect( screen.getByText( 'Expired' ) ).toBeVisible();
	expect( screen.getByText( /^Expires / ) ).toBeVisible();
	expect( screen.queryByText( 'private.example.com' ) ).not.toBeInTheDocument();
	expect( connector.getSnapshotUsage ).toHaveBeenCalled();
	fireEvent.click( within( live ).getByRole( 'button', { name: 'Copy link' } ) );
	await waitFor( () =>
		expect( connector.copyText ).toHaveBeenCalledWith( 'https://one.example.com' )
	);
	const link = screen.getByRole( 'button', { name: 'one.example.com' } );
	expect( screen.queryByRole( 'button', { name: 'Open' } ) ).not.toBeInTheDocument();
	expect( screen.queryByRole( 'button', { name: 'two.example.com' } ) ).not.toBeInTheDocument();
	fireEvent.click( link );
	expect( connector.openExternalUrl ).toHaveBeenCalledWith( 'https://one.example.com' );
	expect( screen.queryByRole( 'button', { name: 'Delete all' } ) ).not.toBeInTheDocument();
	expect( connector.deleteAllSnapshots ).not.toHaveBeenCalled();
} );

it( 'keeps Settings and the open Publish dialog in sync when a preview changes or is deleted', async () => {
	const { connector } = setup( true );
	fireEvent.click( await screen.findByRole( 'button', { name: 'Publish…' } ) );
	const preview = within( await screen.findByRole( 'dialog', { name: 'Preview details' } ) );
	expect( preview.queryByText( 'two.example.com' ) ).not.toBeInTheDocument();
	act( () =>
		connector.emit( 'onSnapshotEvent', {
			event: SNAPSHOT_EVENTS.UPDATED,
			snapshotUrl: 'one.example.com',
			snapshot: {
				atomicSiteId: 1,
				localSiteId: 'one',
				userId: 1,
				name: 'Renamed preview',
				url: 'changed.example.com',
				date: Date.now(),
			},
		} )
	);
	await waitFor( () =>
		expect(
			within( screen.getByTestId( 'settings-previews' ) ).getByText( 'Renamed preview' )
		).toBeInTheDocument()
	);
	fireEvent.click(
		await preview.findByRole( 'link', { name: 'Open preview: changed.example.com' } )
	);
	expect( connector.openExternalUrl ).toHaveBeenCalledWith( 'https://changed.example.com' );
	expect( screen.queryByText( 'one.example.com' ) ).not.toBeInTheDocument();
	act( () => connector.emit( 'onSnapshotEvent', { event: SNAPSHOT_EVENTS.DELETED_ALL } ) );
	const publish = await screen.findByRole( 'dialog', { name: 'Publish' } );
	expect(
		await within( publish ).findByRole( 'button', { name: 'Create preview' } )
	).toBeVisible();
	expect(
		within( screen.getByTestId( 'settings-previews' ) ).queryByRole( 'group', {
			name: 'Live previews',
		} )
	).not.toBeInTheDocument();
} );

it( 'shows preview help without a share prompt when there are no previews', async () => {
	setup( false, [] );
	expect( await screen.findByRole( 'group', { name: 'Preview links' } ) ).toBeVisible();
	expect( screen.getByRole( 'button', { name: 'Learn more' } ) ).toBeVisible();
	expect( screen.queryByText( 'Share a preview of your site' ) ).not.toBeInTheDocument();
	expect( screen.queryByText( /preview sites used/ ) ).not.toBeInTheDocument();
	expect( screen.queryByRole( 'button', { name: 'Delete all' } ) ).not.toBeInTheDocument();
	expect( screen.queryByRole( 'group', { name: 'Live previews' } ) ).not.toBeInTheDocument();
} );

it( 'keeps expired previews accessible when there are no live previews', async () => {
	setup( false, [
		{
			atomicSiteId: 1,
			localSiteId: 'one',
			userId: 1,
			name: 'Expired site',
			url: 'expired.example.com',
			date: Date.now() - 8 * DAY_MS,
		},
	] );
	await screen.findByRole( 'button', { name: 'Show expired previews (1)' } );
	expect( screen.queryByText( /preview sites used/ ) ).not.toBeInTheDocument();
	expect( screen.queryByRole( 'group', { name: 'Live previews' } ) ).not.toBeInTheDocument();
	fireEvent.click( screen.getByRole( 'button', { name: 'Show expired previews (1)' } ) );
	expect( screen.getByText( 'expired.example.com' ) ).toBeVisible();
	expect( screen.getByRole( 'button', { name: 'Remove expired preview' } ) ).toBeVisible();
} );

it( 'confirms individual preview deletion before calling the backend', async () => {
	const { connector } = setup();
	let finish!: () => void;
	connector.deleteSnapshot.mockImplementationOnce(
		() =>
			new Promise< void >( ( resolve ) => {
				finish = resolve;
			} )
	);
	await screen.findByText( '10 of 10 active preview sites' );
	fireEvent.click( screen.getByRole( 'button', { name: 'Delete preview' } ) );
	expect( connector.deleteSnapshot ).not.toHaveBeenCalled();
	const dialog = await screen.findByRole( 'alertdialog', { name: 'Delete preview?' } );
	const close = within( dialog ).getByRole( 'button', { name: 'Close' } );
	expect( dialog ).toHaveTextContent( 'First site' );
	expect( dialog ).toHaveAccessibleDescription(
		'Anyone with the link will lose access, and this can’t be undone. Your local WordPress won’t change.'
	);
	fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Delete' } ) );
	await waitFor( () =>
		expect( connector.deleteSnapshot ).toHaveBeenCalledWith( 'one.example.com' )
	);
	expect( close ).not.toHaveAttribute( 'aria-disabled', 'true' );
	fireEvent.click( close );
	await waitFor( () => expect( screen.queryByRole( 'alertdialog' ) ).not.toBeInTheDocument() );
	await act( async () => finish() );
	expect( connector.deleteSnapshot ).toHaveBeenCalledTimes( 1 );
} );

it( 'keeps a failed inline rename editable without a toast while the form is open', async () => {
	const { connector } = setup();
	connector.renameSnapshot.mockRejectedValueOnce( new Error( 'Rename failed' ) );
	fireEvent.click( await screen.findByRole( 'button', { name: 'Rename preview' } ) );
	const input = await screen.findByRole( 'textbox', { name: 'Preview name' } );
	fireEvent.change( input, { target: { value: 'New name' } } );
	fireEvent.click( screen.getByRole( 'button', { name: 'Save' } ) );
	const alert = await screen.findByRole( 'alert' );
	expect( alert ).toHaveTextContent( 'Couldn’t rename the preview. Try again.' );
	expect( screen.queryByText( 'Rename failed' ) ).not.toBeInTheDocument();
	expect( input ).toHaveValue( 'New name' );
	expect( input ).toHaveAttribute( 'aria-invalid', 'true' );
	expect( input ).toHaveAttribute( 'aria-describedby', alert.id );
	expect( getVisibleToasts() ).toHaveLength( 0 );
	fireEvent.change( input, { target: { value: 'Newer name' } } );
	expect( screen.queryByRole( 'alert' ) ).not.toBeInTheDocument();
	expect( input ).not.toHaveAttribute( 'aria-invalid' );
} );

it( 'reports a failed inline rename after Cancel', async () => {
	const { connector } = setup();
	const gate = deferred< void >();
	connector.renameSnapshot.mockReturnValueOnce( gate.promise );
	fireEvent.click( await screen.findByRole( 'button', { name: 'Rename preview' } ) );
	const input = await screen.findByRole( 'textbox', { name: 'Preview name' } );
	fireEvent.change( input, { target: { value: 'New name' } } );
	fireEvent.click( screen.getByRole( 'button', { name: 'Save' } ) );
	await waitFor( () => expect( connector.renameSnapshot ).toHaveBeenCalledOnce() );
	fireEvent.click( screen.getByRole( 'button', { name: 'Cancel' } ) );
	await waitFor( () => expect( input ).not.toBeInTheDocument() );
	await act( async () => gate.reject( new Error( 'Rename failed' ) ) );
	await waitFor( () =>
		expect( getVisibleToasts() ).toContainEqual(
			expect.objectContaining( {
				title: 'Couldn’t rename the preview',
			} )
		)
	);
	expect( getVisibleToasts()[ 0 ]?.description ).toBeUndefined();
	expect( screen.queryByText( 'Rename failed' ) ).not.toBeInTheDocument();
} );

it( 'maps a known inline preview rename failure to recovery copy', async () => {
	const { connector } = setup();
	connector.renameSnapshot.mockRejectedValueOnce(
		Object.assign( new Error( 'ENOSPC: no space left on device' ), { code: 'ENOSPC' } )
	);
	fireEvent.click( await screen.findByRole( 'button', { name: 'Rename preview' } ) );
	const input = await screen.findByRole( 'textbox', { name: 'Preview name' } );
	fireEvent.change( input, { target: { value: 'New name' } } );
	fireEvent.click( screen.getByRole( 'button', { name: 'Save' } ) );
	expect( await screen.findByRole( 'alert' ) ).toHaveTextContent(
		'Disk is full. Free up space and try again.'
	);
} );

it( 'keeps deletion pending for the same preview after reopening', async () => {
	const { connector } = setup();
	const gate = deferred< void >();
	connector.deleteSnapshot.mockReturnValueOnce( gate.promise );
	fireEvent.click( await screen.findByRole( 'button', { name: 'Delete preview' } ) );
	const first = await screen.findByRole( 'alertdialog' );
	fireEvent.click( within( first ).getByRole( 'button', { name: 'Delete' } ) );
	await waitFor( () => expect( connector.deleteSnapshot ).toHaveBeenCalledTimes( 1 ) );
	fireEvent.click( within( first ).getByRole( 'button', { name: 'Close' } ) );
	await waitFor( () => expect( first ).not.toBeInTheDocument() );
	fireEvent.click( screen.getByRole( 'button', { name: 'Delete preview' } ) );
	const second = await screen.findByRole( 'alertdialog' );
	const again = within( second ).getByRole( 'button', { name: 'Delete' } );
	expect( again ).toHaveAttribute( 'aria-disabled', 'true' );
	fireEvent.click( again );
	expect( connector.deleteSnapshot ).toHaveBeenCalledTimes( 1 );
	await act( async () => gate.resolve() );
	await waitFor( () => expect( second ).not.toBeInTheDocument() );
} );
it( 'identifies equally named previews by hostname before deletion', async () => {
	const common = { userId: 1, date: Date.now(), sequence: 1 };
	setup( false, [
		{ ...common, atomicSiteId: 10, localSiteId: 'one', url: 'one.example.com' },
		{ ...common, atomicSiteId: 11, localSiteId: 'two', url: 'two.example.com' },
	] );
	await screen.findByRole( 'group', { name: 'Live previews' } );
	const contents = [];
	for ( const index of [ 0, 1 ] ) {
		fireEvent.click( screen.getAllByRole( 'button', { name: 'Delete preview' } )[ index ] );
		const modal = await screen.findByRole( 'alertdialog' );
		contents.push( modal.textContent );
		fireEvent.click( within( modal ).getByRole( 'button', { name: 'Cancel' } ) );
		await waitFor( () => expect( modal ).not.toBeInTheDocument() );
	}
	expect( contents[ 0 ] ).toContain( 'one.example.com' );
	expect( contents[ 1 ] ).toContain( 'two.example.com' );
	expect( contents[ 0 ] ).toContain( 'Preview 1' );
} );

it( 'removes an expired preview from Settings while offline', async () => {
	const off = vi.spyOn( navigator, 'onLine', 'get' ).mockReturnValue( false );
	try {
		const { connector } = setup();
		fireEvent.click( await screen.findByRole( 'button', { name: 'Show expired previews (1)' } ) );
		fireEvent.click( screen.getByRole( 'button', { name: 'Remove expired preview' } ) );
		const remove = within(
			await screen.findByRole( 'alertdialog', { name: 'Remove expired preview?' } )
		).getByRole( 'button', { name: 'Remove' } );
		fireEvent.click( remove );
		await waitFor( () =>
			expect( connector.deleteSnapshot ).toHaveBeenCalledExactlyOnceWith( 'two.example.com' )
		);
	} finally {
		off.mockRestore();
	}
} );

const openPreviewActions = async () => {
	await screen.findByText( '10 of 10 active preview sites' );
	fireEvent.click( screen.getByRole( 'button', { name: 'Preview site actions' } ) );
	fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Delete all preview sites' } ) );
};

it( 'confirms before deleting all preview sites and shows the cleared count', async () => {
	let finish!: () => void;
	const { connector } = setup( false, undefined, {
		deleteAllSnapshots: () =>
			new Promise< void >( ( resolve ) => {
				finish = resolve;
			} ),
	} );
	await openPreviewActions();
	await waitFor( () => expect( connector.deleteAllSnapshots ).toHaveBeenCalledOnce() );
	expect( connector.confirmDeleteAllPreviewSites ).toHaveBeenCalledOnce();
	expect( await screen.findByText( 'Loading…' ) ).toBeVisible();
	await act( async () => finish() );
	expect( await screen.findByText( '0 of 10 active preview sites' ) ).toBeVisible();
} );

it( 'does not delete when the confirmation is declined', async () => {
	const { connector } = setup( false, undefined, {
		confirmDeleteAllPreviewSites: async () => false,
	} );
	await openPreviewActions();
	await waitFor( () => expect( connector.confirmDeleteAllPreviewSites ).toHaveBeenCalledOnce() );
	expect( connector.deleteAllSnapshots ).not.toHaveBeenCalled();
} );

it( 'reports a failed deletion inline', async () => {
	setup( false, undefined, {
		deleteAllSnapshots: async () => Promise.reject( new Error( 'Failed' ) ),
	} );
	await openPreviewActions();
	expect(
		await screen.findByText(
			'An error occurred while deleting all preview sites. Please try again.'
		)
	).toBeVisible();
} );
