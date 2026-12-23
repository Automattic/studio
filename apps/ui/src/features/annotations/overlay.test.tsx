import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getVisibleToasts } from '@/data/app-messages';
import { createFakeConnector } from '@/test/fake-connector';
import { renderWithProviders } from '@/test/render';
import { AnnotationOverlay, type AnnotationAnchor } from './overlay';
import {
	changeAnnotation,
	getSiteAnnotations,
	pickAnnotation,
	removeAnnotations,
	setAnnotating,
	stageAnnotations,
} from './store';
import type { ComposerImageAttachment } from '@studio/agent/protocol/composer-attachments';

const SITE = 'one';

afterEach( () => {
	removeAnnotations(
		SITE,
		getSiteAnnotations( SITE ).notes.map( ( note ) => note.id )
	);
	setAnnotating( SITE, false );
} );

async function setup(
	anchor: AnnotationAnchor | null = { left: 20, top: 20 },
	tools?: HTMLDivElement
) {
	const { connector } = renderWithProviders(
		<AnnotationOverlay
			siteId={ SITE }
			anchor={ anchor }
			toolsRef={ { current: tools ?? null } }
			onSend={ vi.fn() }
		/>
	);
	await waitFor( () =>
		expect( document.querySelector( '[data-annotation-overlay]' ) ).not.toBeNull()
	);
	return connector;
}

const annotate = () => act( () => setAnnotating( SITE, true ) );
const pick = () =>
	act( () => {
		pickAnnotation( SITE, { selector: 'h1', tag: 'h1', path: '/' } );
	} );

const image = ( id: string ): ComposerImageAttachment => ( {
	id,
	kind: 'image',
	name: `${ id }.png`,
	mimeType: 'image/png',
	size: 1,
	dataBase64: 'eA==',
} );

describe( 'AnnotationOverlay', () => {
	describe.each( [ 'click', 'Enter' ] )( '%s', ( action ) => {
		it.each( [
			{ batchAnnotations: true, ctrlKey: false, directSendOnly: false, send: false },
			{ batchAnnotations: true, ctrlKey: true, directSendOnly: false, send: true },
			{ batchAnnotations: false, ctrlKey: false, directSendOnly: false, send: true },
			{ batchAnnotations: false, ctrlKey: true, directSendOnly: false, send: false },
			{ batchAnnotations: true, ctrlKey: false, directSendOnly: true, send: true },
			{ batchAnnotations: true, ctrlKey: true, directSendOnly: true, send: true },
			{ batchAnnotations: false, ctrlKey: false, directSendOnly: true, send: true },
			{ batchAnnotations: false, ctrlKey: true, directSendOnly: true, send: true },
		] )(
			'submits with batching $batchAnnotations, Ctrl $ctrlKey and direct only $directSendOnly',
			async ( { batchAnnotations, ctrlKey, send, directSendOnly } ) => {
				const onSend = vi.fn();
				const connector = createFakeConnector( { preferences: { batchAnnotations } } );
				renderWithProviders(
					<AnnotationOverlay
						directSendOnly={ directSendOnly }
						siteId={ SITE }
						anchor={ { left: 20, top: 20 } }
						onSend={ onSend }
					/>,
					{ connector }
				);
				annotate();
				pick();
				const editor = within( await screen.findByRole( 'group', { name: 'Annotation' } ) );
				const submit = await editor.findByRole( 'button', {
					name:
						! directSendOnly && batchAnnotations ? 'Add annotation to batch' : 'Send annotation',
				} );
				expect( editor.getAllByRole( 'button' ) ).toEqual( [ submit ] );
				expect( submit ).toBeDisabled();
				const noteId = getSiteAnnotations( SITE ).editingId;
				const input = editor.getByRole( 'textbox' );
				fireEvent.change( input, { target: { value: 'Change this heading' } } );
				if ( action === 'click' ) {
					if ( ctrlKey ) fireEvent.keyDown( input, { key: 'Control', ctrlKey } );
					expect( submit ).toHaveAccessibleName(
						send ? 'Send annotation' : 'Add annotation to batch'
					);
					fireEvent.click( submit, { ctrlKey } );
				} else {
					fireEvent.keyDown( input, { key: 'Enter', ctrlKey } );
				}
				expect( screen.queryByRole( 'group', { name: 'Annotation' } ) ).not.toBeInTheDocument();
				if ( directSendOnly ) {
					expect( ( await connector.getUserPreferences() ).batchAnnotations ).toBe(
						batchAnnotations
					);
					expect( getSiteAnnotations( SITE ).notes[ 0 ].staged ).toBeFalsy();
				}
				if ( send ) {
					expect( onSend ).toHaveBeenCalledExactlyOnceWith( [ noteId ] );
				} else {
					expect( getSiteAnnotations( SITE ).notes[ 0 ].batched ).toBe( true );
					expect( getSiteAnnotations( SITE ).notes[ 0 ].staged ).toBe( true );
					expect( onSend ).not.toHaveBeenCalled();
				}
			}
		);
	} );

	it( 'focuses the end of the comment when reopening a note', async () => {
		await setup();
		annotate();
		pick();
		const comment = 'Change this heading';
		fireEvent.change( screen.getByRole( 'textbox' ), { target: { value: comment } } );
		act( () => setAnnotating( SITE, false ) );
		annotate();
		const input = screen.getByRole< HTMLTextAreaElement >( 'textbox' );
		expect( input ).toHaveFocus();
		expect( [ input.selectionStart, input.selectionEnd ] ).toEqual( [
			comment.length,
			comment.length,
		] );
	} );

	it( 'restores the default action on release or window blur', async () => {
		await setup();
		annotate();
		pick();
		const input = screen.getByRole( 'textbox' );
		const button = screen.getByRole( 'button', { name: 'Add annotation to batch' } );
		fireEvent.keyDown( input, { key: 'Control', ctrlKey: true } );
		expect( button ).toHaveAccessibleName( 'Send annotation' );
		fireEvent.keyUp( input, { key: 'Control' } );
		expect( button ).toHaveAccessibleName( 'Add annotation to batch' );
		fireEvent.keyDown( input, { key: 'Control', ctrlKey: true } );
		fireEvent.blur( window );
		expect( button ).toHaveAccessibleName( 'Add annotation to batch' );
	} );

	it.each( [
		{ name: 'top edge', anchor: { left: 24, top: 24 }, height: 120 },
		{ name: 'bottom edge', anchor: { left: 376, top: 276 }, height: 120 },
		{
			name: 'limited space',
			anchor: { left: 200, top: 150 },
			height: 240,
		},
	] )(
		'keeps the editor within the viewport and clear of the marker at the $name',
		async ( { anchor, height } ) => {
			const viewport = { width: 400, height: 300 };
			const editorWidth = 340;
			const dimensions = [
				vi.spyOn( HTMLElement.prototype, 'clientWidth', 'get' ).mockReturnValue( viewport.width ),
				vi.spyOn( HTMLElement.prototype, 'clientHeight', 'get' ).mockReturnValue( viewport.height ),
				vi.spyOn( HTMLElement.prototype, 'offsetWidth', 'get' ).mockReturnValue( editorWidth ),
				vi.spyOn( HTMLElement.prototype, 'offsetHeight', 'get' ).mockReturnValue( height ),
				vi.spyOn( HTMLElement.prototype, 'scrollHeight', 'get' ).mockReturnValue( height ),
			];
			try {
				await setup( anchor );
				annotate();
				pick();
				const editor = await screen.findByRole( 'group', { name: 'Annotation' } );
				const top = parseFloat( editor.style.top );
				const left = parseFloat( editor.style.left );
				const maxHeight = parseFloat( editor.style.maxHeight );
				const bottom = top + Math.min( height, maxHeight );
				expect( maxHeight ).toBeGreaterThan( 0 );
				expect( top ).toBeGreaterThanOrEqual( 0 );
				expect( left ).toBeGreaterThanOrEqual( 0 );
				expect( left + editorWidth ).toBeLessThanOrEqual( viewport.width );
				expect( top > anchor.top || bottom < anchor.top ).toBe( true );
				expect( bottom ).toBeLessThanOrEqual( viewport.height );
			} finally {
				dimensions.forEach( ( dimension ) => dimension.mockRestore() );
			}
		}
	);

	it.each( [
		{ name: 'above a right-edge selection', width: 400, top: 140, height: 130, side: 'top' },
		{ name: 'below a top-edge selection', width: 400, top: 5, height: 140, side: 'bottom' },
		{ name: 'beside a full-height selection', width: 800, top: 0, height: 300, side: 'left' },
		{
			name: 'to the right of a full-height selection',
			width: 800,
			top: 0,
			height: 300,
			side: 'right',
		},
		{
			name: 'above a tall selection with inline thumbnails',
			width: 400,
			top: 90,
			height: 185,
			editorHeight: 104,
			side: 'top',
		},
		{
			name: 'above the selection as a long note grows',
			width: 400,
			top: 100,
			height: 180,
			editorHeight: 140,
			side: 'top',
		},
	] )(
		'places the editor $name in a scrolled, scaled preview',
		async ( { width, top, height, side, editorHeight = 104 } ) => {
			const left = side === 'right' ? 0 : width - 230;
			const dimensions = [
				vi.spyOn( HTMLElement.prototype, 'clientWidth', 'get' ).mockReturnValue( width ),
				vi.spyOn( HTMLElement.prototype, 'clientHeight', 'get' ).mockReturnValue( 300 ),
				vi.spyOn( HTMLElement.prototype, 'offsetWidth', 'get' ).mockReturnValue( 340 ),
				vi.spyOn( HTMLElement.prototype, 'offsetHeight', 'get' ).mockReturnValue( editorHeight ),
			];
			try {
				await setup( {
					left: left + 230,
					top,
					origin: { left: 0, top: -80, scaleX: 0.5, scaleY: 0.5 },
				} );
				annotate();
				act( () => {
					pickAnnotation(
						SITE,
						{
							kind: 'region',
							documentRect: {
								left: left * 2,
								top: ( top + 80 ) * 2,
								width: 460,
								height: height * 2,
							},
						},
						{ images: [ image( 'capture' ) ] }
					);
				} );
				const editor = screen.getByRole( 'group', { name: 'Annotation' } );
				const x = parseFloat( editor.style.left );
				const y = parseFloat( editor.style.top );
				const visibleHeight = Math.min( editorHeight, parseFloat( editor.style.maxHeight ) );
				expect( visibleHeight ).toBeGreaterThanOrEqual( 48 );
				if ( visibleHeight < 104 ) expect( editor ).toHaveAttribute( 'data-compact' );
				else expect( editor ).not.toHaveAttribute( 'data-compact' );
				expect( within( editor ).getByRole( 'textbox' ) ).toHaveFocus();
				expect( x ).toBeGreaterThanOrEqual( 0 );
				expect( x + 340 ).toBeLessThanOrEqual( width );
				expect( y ).toBeGreaterThanOrEqual( 0 );
				expect( y + visibleHeight ).toBeLessThanOrEqual( 300 );
				const marker = getSiteAnnotations( SITE ).notes[ 0 ].regionMarker!;
				const markerX = marker.left * 0.5;
				const markerY = marker.top * 0.5 - 80;
				if ( side === 'top' || side === 'bottom' ) {
					expect( markerY ).toBe( side === 'top' ? top : top + height );
					expect( markerX ).toBe( left );
					expect( side === 'top' ? markerY - y - visibleHeight : y - markerY ).toBe( 22 );
				} else {
					expect( markerX ).toBe( side === 'left' ? left : left + 230 );
					expect( markerY ).toBe( top );
					expect( side === 'left' ? markerX - x - 340 : x - markerX ).toBe( 22 );
				}
				expect( within( editor ).getByRole( 'img', { name: 'capture.png' } ) ).toBeVisible();
			} finally {
				dimensions.forEach( ( dimension ) => dimension.mockRestore() );
			}
		}
	);

	it( 'keeps the tools reachable and expands for an attachment error and discard actions', async () => {
		const toolbar = document.createElement( 'div' );
		const bounds = new DOMRect( 190, 517, 120, 48 );
		vi.spyOn( toolbar, 'getBoundingClientRect' ).mockReturnValue( bounds );
		let height = 104;
		const dimensions = [
			vi.spyOn( HTMLElement.prototype, 'clientWidth', 'get' ).mockReturnValue( 500 ),
			vi.spyOn( HTMLElement.prototype, 'clientHeight', 'get' ).mockReturnValue( 581 ),
			vi.spyOn( HTMLElement.prototype, 'offsetWidth', 'get' ).mockReturnValue( 340 ),
			vi.spyOn( HTMLElement.prototype, 'offsetHeight', 'get' ).mockImplementation( () => height ),
		];
		try {
			await setup( { left: 417, top: 38, origin: { left: 0, top: 0 } }, toolbar );
			annotate();
			act( () => {
				pickAnnotation(
					SITE,
					{
						kind: 'region',
						documentRect: { left: 65, top: 38, width: 352, height: 400 },
					},
					{ images: [ image( 'capture' ) ] }
				);
			} );
			const editor = screen.getByRole( 'group', { name: 'Annotation' } );
			const input = within( editor ).getByRole( 'textbox' );
			const bottom = () => parseFloat( editor.style.top ) + parseFloat( editor.style.maxHeight );
			expect( editor ).toHaveAttribute( 'data-compact' );
			expect( parseFloat( editor.style.top ) ).toBeGreaterThan( 438 );
			expect( bottom() ).toBeLessThan( bounds.top );
			fireEvent.change( input, { target: { value: 'Preserve this draft' } } );
			height = 158;
			fireEvent.paste( input, {
				clipboardData: { files: [ new File( [ 'text' ], 'test.txt', { type: 'text/plain' } ) ] },
			} );
			expect( within( editor ).getByRole( 'alert' ) ).toHaveTextContent( 'Only PNG' );
			expect( editor ).not.toHaveAttribute( 'data-compact' );
			expect( parseFloat( editor.style.maxHeight ) ).toBeGreaterThanOrEqual( height );
			expect( bottom() ).toBeLessThan( bounds.top );
			fireEvent.keyDown( input, { key: 'Escape' } );
			expect( within( editor ).getByRole( 'button', { name: 'Discard' } ) ).toBeVisible();
			fireEvent.click( within( editor ).getByRole( 'button', { name: 'Cancel' } ) );
			expect( input ).toHaveValue( 'Preserve this draft' );
			expect( input ).toHaveFocus();
		} finally {
			dimensions.forEach( ( dimension ) => dimension.mockRestore() );
		}
	} );

	it( 'leaves annotation mode with Escape while a notification is visible', async () => {
		await setup();
		render( <div role="dialog" aria-modal="false" data-slot="toast" /> );
		annotate();
		pick();
		fireEvent.keyDown( screen.getByRole( 'textbox', { name: 'Describe the change' } ), {
			key: 'Escape',
		} );
		expect(
			screen.queryByRole( 'textbox', { name: 'Describe the change' } )
		).not.toBeInTheDocument();
		expect( screen.queryByRole( 'toolbar', { name: 'Annotations' } ) ).not.toBeInTheDocument();
	} );

	it( 'leaves the annotation open for Escape in a dialog and ignores closed dialogs', async () => {
		await setup();
		annotate();
		pick();
		const dialog = render( <div role="dialog" data-slot="dialog-content" /> );
		fireEvent.keyDown( screen.getByRole( 'dialog' ), { key: 'Escape' } );
		expect( screen.getByRole( 'textbox', { name: 'Describe the change' } ) ).toBeInTheDocument();
		dialog.rerender( <div role="dialog" data-slot="dialog-content" data-closed="" /> );
		fireEvent.keyDown( screen.getByRole( 'textbox', { name: 'Describe the change' } ), {
			key: 'Escape',
		} );
		expect(
			screen.queryByRole( 'textbox', { name: 'Describe the change' } )
		).not.toBeInTheDocument();
	} );

	describe( 'images', () => {
		it( 'keeps the region capture attached while allowing reference images to be removed', async () => {
			annotate();
			act( () => {
				pickAnnotation(
					SITE,
					{ kind: 'region', path: '/' },
					{ images: [ image( 'capture' ), image( 'reference' ) ] }
				);
			} );
			await setup();
			expect( screen.getByRole( 'img', { name: 'capture.png' } ) ).toBeVisible();
			expect( screen.getByRole( 'img', { name: 'reference.png' } ) ).toBeVisible();
			expect( screen.getAllByRole( 'button', { name: 'Remove attachment' } ) ).toHaveLength( 1 );
			fireEvent.click( screen.getByRole( 'button', { name: 'Remove attachment' } ) );
			expect( getSiteAnnotations( SITE ).notes[ 0 ].images ).toEqual( [ image( 'capture' ) ] );
			expect( screen.queryByRole( 'img', { name: 'reference.png' } ) ).not.toBeInTheDocument();
			expect(
				screen.queryByRole( 'button', { name: 'Remove attachment' } )
			).not.toBeInTheDocument();
		} );

		it( 'hides the drawing capture while keeping reference images editable', async () => {
			annotate();
			act( () => {
				pickAnnotation(
					SITE,
					{ kind: 'drawing', path: '/' },
					{ images: [ image( 'capture' ), image( 'reference' ) ] }
				);
			} );
			await setup();
			expect( screen.queryByRole( 'img', { name: 'capture.png' } ) ).not.toBeInTheDocument();
			expect( screen.getByRole( 'img', { name: 'reference.png' } ) ).toBeVisible();
			const input = screen.getByRole( 'textbox', { name: 'Describe the change' } );
			fireEvent.keyDown( input, { key: 'Escape' } );
			expect( input ).toBeVisible();
			expect( screen.getByRole( 'alert' ) ).toHaveTextContent( 'Discard this annotation?' );
			expect( screen.getByRole( 'textbox' ) ).toHaveFocus();
			fireEvent.click( screen.getByRole( 'button', { name: 'Cancel' } ) );
			fireEvent.click( screen.getByRole( 'button', { name: 'Remove attachment' } ) );
			expect( getSiteAnnotations( SITE ).notes[ 0 ].images ).toEqual( [ image( 'capture' ) ] );
			expect( screen.queryByRole( 'list', { name: 'Attachments' } ) ).not.toBeInTheDocument();
			fireEvent.keyDown( input, { key: 'Escape' } );
			expect( screen.queryByRole( 'group', { name: 'Annotation' } ) ).not.toBeInTheDocument();
			expect( getSiteAnnotations( SITE ).notes ).toHaveLength( 0 );
		} );

		function editNote( otherImages: ComposerImageAttachment[] = [] ) {
			let editing = '';
			act( () => {
				setAnnotating( SITE, true );
				if ( otherImages.length ) {
					const other = pickAnnotation( SITE, { selector: 'p' } )!;
					changeAnnotation( SITE, other, { images: otherImages } );
					stageAnnotations( SITE );
				}
				editing = pickAnnotation( SITE, { selector: 'h1' } )!;
			} );
			return () =>
				getSiteAnnotations( SITE ).notes.find( ( note ) => note.id === editing )?.images ?? [];
		}
		const paste = ( files: File[] ) =>
			fireEvent.paste( screen.getByRole( 'textbox', { name: 'Describe the change' } ), {
				clipboardData: { files },
			} );

		it( 'keeps drop feedback across child elements, attaches the dropped image, and removes it', async () => {
			const images = editNote();
			await setup();
			const editor = screen.getByRole( 'group', { name: 'Annotation' } );
			const input = screen.getByRole( 'textbox', { name: 'Describe the change' } );
			const dataTransfer = {
				types: [ 'Files' ],
				files: [ new File( [ 'x' ], 'dropped.png', { type: 'image/png' } ) ],
			};
			fireEvent.dragEnter( editor, { dataTransfer } );
			expect( screen.getByText( 'Drop to attach' ) ).toBeInTheDocument();
			fireEvent.dragEnter( input, { dataTransfer } );
			fireEvent.dragLeave( editor, { dataTransfer } );
			expect( screen.getByText( 'Drop to attach' ) ).toBeInTheDocument();
			fireEvent.drop( input, { dataTransfer } );
			expect( screen.queryByText( 'Drop to attach' ) ).not.toBeInTheDocument();
			await waitFor( () =>
				expect( images().map( ( item ) => item.name ) ).toEqual( [ 'dropped.png' ] )
			);
			fireEvent.click( screen.getByRole( 'button', { name: 'Remove attachment' } ) );
			await waitFor( () => expect( images() ).toHaveLength( 0 ) );
			expect( input ).toBeInTheDocument();
			fireEvent.dragEnter( editor, { dataTransfer } );
			expect( screen.getByText( 'Drop to attach' ) ).toBeInTheDocument();
			fireEvent.dragEnd( window );
			expect( screen.queryByText( 'Drop to attach' ) ).not.toBeInTheDocument();
		} );

		it( 'reserves one slot for the original when pasting photo references', async () => {
			const images = editNote();
			renderWithProviders(
				<AnnotationOverlay
					siteId={ SITE }
					anchor={ { left: 10, top: 10 } }
					directSendOnly
					reservedImage={ image( 'original' ) }
					onSend={ vi.fn() }
				/>
			);
			await screen.findByRole( 'textbox', { name: 'Describe the change' } );
			paste(
				[ 'one', 'two', 'three', 'four' ].map(
					( name ) => new File( [ name ], name + '.png', { type: 'image/png' } )
				)
			);
			await waitFor( () =>
				expect( screen.getByRole( 'alert' ) ).toHaveTextContent( 'You can attach up to 4 images' )
			);
			expect( images().map( ( item ) => item.name ) ).toEqual( [
				'one.png',
				'two.png',
				'three.png',
			] );
		} );

		it( 'keeps the photo note editable and blocks both send shortcuts for a text-only model', async () => {
			const onSend = vi.fn();
			editNote();
			renderWithProviders(
				<AnnotationOverlay
					siteId={ SITE }
					anchor={ { left: 10, top: 10 } }
					directSendOnly
					sendDisabled
					onSend={ onSend }
				/>
			);
			const input = await screen.findByRole( 'textbox', { name: 'Describe the change' } );
			fireEvent.change( input, { target: { value: 'Crop this' } } );
			const send = screen.getByRole( 'button', { name: 'Send annotation' } );
			expect( send ).toBeDisabled();
			fireEvent.keyDown( input, { key: 'Enter' } );
			fireEvent.keyDown( input, { key: 'Enter', ctrlKey: true } );
			expect( onSend ).not.toHaveBeenCalled();
			expect( input ).toHaveValue( 'Crop this' );
			expect( input ).toBeEnabled();
		} );

		it( 'counts the other notes’ images against the message’s image limit', async () => {
			const images = editNote( [ 'a', 'b', 'c' ].map( image ) );
			await setup( { left: 10, top: 10 } );
			paste( [
				new File( [ 'x' ], 'four.png', { type: 'image/png' } ),
				new File( [ 'x' ], 'five.png', { type: 'image/png' } ),
			] );
			await waitFor( () =>
				expect( images().map( ( item ) => item.name ) ).toEqual( [ 'four.png' ] )
			);
			expect( screen.getByRole( 'alert' ) ).toHaveTextContent( 'You can attach up to 4 images' );
			expect( getVisibleToasts() ).toEqual( [] );
		} );

		it( 'processes a second paste after the previous image finishes preparing', async () => {
			const images = editNote();
			await setup();
			paste( [ new File( [ 'first' ], 'first.png', { type: 'image/png' } ) ] );
			expect( getSiteAnnotations( SITE ).preparing ).toBe( true );
			paste( [ new File( [ 'second' ], 'second.png', { type: 'image/png' } ) ] );
			await waitFor( () =>
				expect( images().map( ( image ) => image.name ) ).toEqual( [ 'first.png', 'second.png' ] )
			);
			expect( getSiteAnnotations( SITE ).preparing ).toBe( false );
		} );

		it( 'rejects unsupported images instead of attaching them as filesystem paths', async () => {
			const images = editNote();
			const connector = await setup( { left: 10, top: 10 } );
			paste( [ new File( [ '<svg />' ], 'reference.svg', { type: 'image/svg+xml' } ) ] );
			await act( async () => {} );
			expect( images() ).toHaveLength( 0 );
			expect( connector.getFilePath ).not.toHaveBeenCalled();
		} );
	} );

	it( 'leaves staged annotation actions in the header without a bottom toolbar', async () => {
		act( () => {
			setAnnotating( SITE, true );
			const id = pickAnnotation( SITE, { selector: 'h1' } )!;
			changeAnnotation( SITE, id, { comment: 'Make the heading smaller' } );
			stageAnnotations( SITE );
		} );
		await setup( null );
		expect( screen.queryByRole( 'toolbar' ) ).not.toBeInTheDocument();
		expect( screen.queryByRole( 'button', { name: /^Send/ } ) ).not.toBeInTheDocument();
		expect( getSiteAnnotations( SITE ).notes[ 0 ].staged ).toBe( true );
	} );
} );
