import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { deferred } from '@/test/deferred';
import { renderWithProviders } from '@/test/render';
import { ImageGallery } from './index';
import { ImageViewer } from './viewer';

const photos = [ 'Garden', 'Forest', 'Desert' ].map( ( label ) => ( {
	label,
	name: label + '.png',
	src: 'data:image/png;base64,eA==',
} ) );

describe( 'Chat images', () => {
	it( 'uses one dialog for the grid and fitted view and restores keyboard focus at each step', async () => {
		const { user } = renderWithProviders( <ImageGallery compact images={ photos } /> );
		const stack = await screen.findByRole( 'button', { name: 'Open gallery of 3 images' } );
		stack.focus();
		await user.keyboard( '{Enter}' );
		const dialog = await screen.findByRole( 'dialog', { name: 'Image gallery' } );
		const gallery = within( dialog );
		expect( gallery.getByRole( 'button', { name: 'Download All' } ) ).toHaveTextContent(
			'Download All'
		);
		expect( gallery.queryByText( 'Forest.png' ) ).not.toBeInTheDocument();
		const first = gallery.getByRole( 'button', { name: 'View Garden' } );
		await waitFor( () => expect( first ).toHaveFocus() );
		await user.keyboard( '{ArrowRight}{Enter}' );
		expect( screen.getByRole( 'dialog', { name: 'Forest' } ) ).toBe( dialog );
		expect(
			within( gallery.getByRole( 'button', { name: 'Back to gallery' } ) ).getByRole( 'img', {
				name: 'Forest',
			} )
		).toHaveAttribute( 'data-save-image', 'Forest.png' );
		expect( gallery.getByRole( 'button', { name: 'Download' } ) ).toHaveTextContent( 'Download' );
		expect( gallery.getByText( 'Forest.png' ) ).toBeVisible();
		const track = within( gallery.getByRole( 'group', { name: 'Image thumbnails' } ) );
		const thumbnails = track.getAllByRole( 'button' );
		expect( thumbnails.map( ( button ) => button.getAttribute( 'aria-label' ) ) ).toEqual( [
			'View Garden',
			'View Forest',
			'View Desert',
		] );
		expect( thumbnails[ 1 ] ).toHaveAttribute( 'aria-current', 'true' );
		await user.click( thumbnails[ 0 ] );
		expect( screen.getByRole( 'dialog', { name: 'Garden' } ) ).toBe( dialog );
		await user.keyboard( '{ArrowRight}' );
		expect( thumbnails[ 1 ] ).toHaveFocus();
		await user.keyboard( '{ArrowRight}' );
		expect( screen.getByRole( 'dialog', { name: 'Desert' } ) ).toBe( dialog );
		expect( gallery.getByText( 'Desert.png' ) ).toBeVisible();
		await user.keyboard( '{Escape}' );
		expect( gallery.getByRole( 'button', { name: 'View Desert' } ) ).toHaveFocus();
		await user.keyboard( '{Escape}' );
		await waitFor( () => expect( stack ).toHaveFocus() );
		expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();
	} );

	it( 'ignores a late image decode after a different tile was selected', async () => {
		const { user } = renderWithProviders( <ImageGallery images={ photos } /> );
		await user.click( await screen.findByRole( 'button', { name: 'Open gallery of 3 images' } ) );
		const dialog = await screen.findByRole( 'dialog' );
		const gallery = within( dialog );
		const tile = gallery.getByRole( 'button', { name: 'View Garden' } );
		const image = within( tile ).getByRole( 'img' );
		const pending = deferred< void >();
		Object.defineProperties( image, {
			complete: { value: false },
			decode: { value: () => pending.promise },
		} );
		await user.click( tile );
		expect( dialog ).toHaveAccessibleName( 'Image gallery' );
		await user.click( gallery.getByRole( 'button', { name: 'View Forest' } ) );
		pending.resolve();
		await pending.promise;
		expect( dialog ).toHaveAccessibleName( 'Forest' );
	} );

	it( 'opens a single attachment directly and closes on the backdrop', async () => {
		const { user } = renderWithProviders(
			<ImageGallery compact images={ photos.slice( 0, 1 ) } />
		);
		const trigger = await screen.findByRole( 'button', { name: 'View Garden' } );
		await user.click( trigger );
		const dialog = await screen.findByRole( 'dialog', { name: 'Garden' } );
		expect( within( dialog ).getByRole( 'img' ) ).toHaveAttribute( 'src', photos[ 0 ].src );
		expect(
			within( dialog ).queryByRole( 'button', { name: 'Back to gallery' } )
		).not.toBeInTheDocument();
		await user.click( dialog );
		await waitFor( () => expect( trigger ).toHaveFocus() );
	} );

	it( 'keeps a failed image dismissible and returns to the selected tile', async () => {
		const { user } = renderWithProviders( <ImageGallery images={ photos } /> );
		await user.click( await screen.findByRole( 'button', { name: 'Open gallery of 3 images' } ) );
		const gallery = within( await screen.findByRole( 'dialog' ) );
		const tile = gallery.getByRole( 'button', { name: 'View Forest' } );
		await user.click( tile );
		fireEvent.error(
			within( gallery.getByRole( 'button', { name: 'Back to gallery' } ) ).getByRole( 'img', {
				name: 'Forest',
			} )
		);
		expect( gallery.getByRole( 'status' ) ).toHaveTextContent( 'Image could not load' );
		expect( gallery.queryByRole( 'button', { name: 'Download' } ) ).not.toBeInTheDocument();
		await user.click( gallery.getByRole( 'button', { name: 'Back to gallery' } ) );
		expect( tile ).toHaveFocus();
		await user.click( gallery.getByRole( 'button', { name: 'Close' } ) );
		await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
	} );

	it( 'closes directly from a fitted image and reopens on the grid', async () => {
		const { user } = renderWithProviders( <ImageGallery compact images={ photos } /> );
		const stack = await screen.findByRole( 'button', { name: 'Open gallery of 3 images' } );
		await user.click( stack );
		const gallery = within( await screen.findByRole( 'dialog' ) );
		await user.click( gallery.getByRole( 'button', { name: 'View Forest' } ) );
		await user.click( gallery.getByRole( 'button', { name: 'Close' } ) );
		await waitFor( () => expect( stack ).toHaveFocus() );
		expect( stack ).toHaveAttribute( 'aria-expanded', 'false' );
		await user.click( stack );
		expect( await screen.findByRole( 'dialog', { name: 'Image gallery' } ) ).toBeVisible();
	} );

	it( 'leaves the inline queue thumbnail alone', async () => {
		renderWithProviders( <ImageGallery inline images={ photos } /> );
		expect( await screen.findAllByRole( 'img' ) ).toHaveLength( 3 );
		expect( screen.queryByRole( 'button' ) ).not.toBeInTheDocument();
	} );

	it( 'keeps the option viewer actions for image questions', async () => {
		let choice = '';
		renderWithProviders(
			<ImageViewer
				images={ photos }
				open
				index={ 1 }
				onIndexChange={ () => {} }
				onClose={ () => {} }
				onChoose={ ( label ) => {
					choice = label;
				} }
			/>
		);
		const viewer = within( await screen.findByRole( 'dialog', { name: 'Forest' } ) );
		expect( viewer.getByRole( 'button', { name: 'Next option' } ) ).toBeVisible();
		fireEvent.click( viewer.getByRole( 'button', { name: 'Choose' } ) );
		expect( choice ).toBe( 'Forest' );
	} );
} );
