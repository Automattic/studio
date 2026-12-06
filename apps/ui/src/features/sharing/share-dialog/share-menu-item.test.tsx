import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { Menu } from '@studio/ds';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { getVisibleToasts } from '@/data/app-messages';
import { SessionUIProvider } from '@/data/use-session-ui';
import { deferred } from '@/test/deferred';
import { createFakeConnector, makeSite, TEST_USER } from '@/test/fake-connector';
import { renderWithProviders } from '@/test/render';
import { SiteShareMenuItem } from './share-menu-item';

it( 'copies and visits previews and recovers from a failed copy', async () => {
	const site = makeSite( { id: 'share-menu' } );
	const copyText = vi
		.fn( async () => {} )
		.mockRejectedValueOnce( new Error( 'Clipboard unavailable' ) );
	const openExternalUrl = vi.fn( async () => {} );
	const publishPreviewSite = vi.fn( async () => ( { url: 'https://new.example.com' } ) );
	const preview = {
		atomicSiteId: 1,
		localSiteId: site.id,
		userId: TEST_USER.id,
		url: 'review.example.com',
		shareUrl: 'https://review.example.com/?share=review-token',
		name: 'Design review',
		date: Date.now(),
	};
	const connector = createFakeConnector(
		{ sites: [ site ], user: TEST_USER },
		{
			publishPreviewSite,
			getSnapshotUsage: async () => ( { siteCount: 1, siteLimit: 5, siteCreationBlocked: false } ),
			copyText,
			openExternalUrl,
			getSnapshots: async () => [
				preview,
				{ ...preview, atomicSiteId: 2, name: 'Expired', date: 0 },
				{ ...preview, atomicSiteId: 3, localSiteId: 'other', name: 'Other site' },
			],
		}
	);
	renderWithProviders(
		<SessionUIProvider>
			<Menu.Root>
				<Menu.Trigger>Actions</Menu.Trigger>
				<Menu.Popup>
					<SiteShareMenuItem site={ site } disabled={ false } />
				</Menu.Popup>
			</Menu.Root>
		</SessionUIProvider>,
		{ connector }
	);
	const open = async () => {
		fireEvent.click( await screen.findByRole( 'button', { name: 'Actions' } ) );
		await waitFor( () =>
			expect( screen.getByRole( 'menuitem', { name: 'Share' } ) ).toHaveAttribute(
				'aria-haspopup',
				'menu'
			)
		);
		const share = screen.getByRole( 'menuitem', { name: 'Share' } );
		fireEvent.keyDown( share, { key: 'ArrowRight' } );
	};
	await open();
	fireEvent.keyDown( await screen.findByRole( 'menuitem', { name: 'Copy links' } ), {
		key: 'ArrowRight',
	} );
	expect( screen.queryByRole( 'menuitem', { name: 'Expired' } ) ).not.toBeInTheDocument();
	expect( screen.queryByRole( 'menuitem', { name: 'Other site' } ) ).not.toBeInTheDocument();
	const item = await screen.findByRole( 'menuitem', { name: 'Design review' } );
	fireEvent.click( item );
	expect( connector.trackEvent ).toHaveBeenCalledWith(
		TRACKS_EVENTS.PREVIEW_SITE_OPEN,
		{
			action: 'copy',
			entry_point: 'share_menu',
			blog_id: preview.atomicSiteId,
		},
		site.id
	);
	await waitFor( () =>
		expect( within( item ).getByRole( 'status' ) ).toHaveTextContent( 'Could not copy' )
	);
	fireEvent.click( item );
	await waitFor( () =>
		expect( within( item ).getByRole( 'status' ) ).toHaveTextContent( 'Copied' )
	);
	const firstAnnouncement = within( item ).getByText( 'Copied' );
	fireEvent.click( item );
	await waitFor( () => expect( firstAnnouncement ).not.toBeInTheDocument() );
	expect( within( item ).getByRole( 'status' ) ).toHaveTextContent( 'Copied' );
	expect( item ).toBeVisible();
	expect( copyText ).toHaveBeenCalledTimes( 3 );
	expect( copyText ).toHaveBeenLastCalledWith( preview.shareUrl );
	expect( getVisibleToasts() ).toHaveLength( 0 );

	const pendingCopy = deferred< void >();
	copyText.mockReturnValueOnce( pendingCopy.promise );
	fireEvent.click( item );
	fireEvent.keyDown( item, { key: 'ArrowLeft' } );
	await waitFor( () =>
		expect( item.closest( '[role="menu"]' ) ).not.toHaveAttribute( 'data-open' )
	);
	await act( async () => pendingCopy.resolve() );
	expect( getVisibleToasts() ).toContainEqual(
		expect.objectContaining( { title: 'Link copied' } )
	);

	fireEvent.keyDown( await screen.findByRole( 'menuitem', { name: 'Visit previews' } ), {
		key: 'ArrowRight',
	} );
	fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Design review' } ) );
	await waitFor( () => expect( openExternalUrl ).toHaveBeenCalledWith( preview.shareUrl ) );
	expect( connector.trackEvent ).toHaveBeenCalledWith(
		TRACKS_EVENTS.PREVIEW_SITE_OPEN,
		{
			action: 'open',
			entry_point: 'share_menu',
			blog_id: preview.atomicSiteId,
		},
		site.id
	);
	await open();
	fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Create preview' } ) );
	await waitFor( () =>
		expect( publishPreviewSite ).toHaveBeenCalledWith( site.id, undefined, undefined )
	);
} );

it.each( [ 'signed out', 'at the preview limit', 'blocked', 'offline', 'busy' ] )(
	'prevents creation when %s',
	async ( condition ) => {
		const site = makeSite( { id: `creation-${ condition }` } );
		const originalOnline = Object.getOwnPropertyDescriptor( window.navigator, 'onLine' );
		if ( condition === 'offline' ) {
			Object.defineProperty( window.navigator, 'onLine', { configurable: true, value: false } );
		}
		const connector = createFakeConnector(
			{ sites: [ site ], user: condition === 'signed out' ? null : TEST_USER },
			{
				getSnapshotUsage: async () => ( {
					siteCount: condition === 'at the preview limit' ? 5 : 0,
					siteLimit: 5,
					siteCreationBlocked: condition === 'blocked',
				} ),
			}
		);
		try {
			renderWithProviders(
				<SessionUIProvider>
					<Menu.Root>
						<Menu.Trigger>Actions</Menu.Trigger>
						<Menu.Popup>
							<SiteShareMenuItem site={ site } disabled={ condition === 'busy' } />
						</Menu.Popup>
					</Menu.Root>
				</SessionUIProvider>,
				{ connector }
			);
			fireEvent.click( await screen.findByRole( 'button', { name: 'Actions' } ) );
			const share = await screen.findByRole( 'menuitem', { name: 'Share' } );
			if ( condition === 'busy' ) {
				expect( share ).toHaveAttribute( 'aria-disabled', 'true' );
				return;
			}
			fireEvent.keyDown( share, { key: 'ArrowRight' } );
			expect( await screen.findByRole( 'menuitem', { name: 'Create preview' } ) ).toHaveAttribute(
				'aria-disabled',
				'true'
			);
			expect( connector.publishPreviewSite ).not.toHaveBeenCalled();
		} finally {
			if ( condition === 'offline' ) {
				if ( originalOnline ) Object.defineProperty( window.navigator, 'onLine', originalOnline );
				else Reflect.deleteProperty( window.navigator, 'onLine' );
			}
		}
	}
);
