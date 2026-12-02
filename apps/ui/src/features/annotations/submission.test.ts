import { DESIGN_SYSTEM_PREVIEW_PATH } from '@studio/agent/protocol/chat-artifacts';
import {
	MAX_VISUAL_ANNOTATIONS,
	validateStudioVisualAnnotations,
} from '@studio/agent/protocol/visual-annotations';
import { describe, expect, it } from 'vitest';
import { annotationSubmission } from './submission';
import type { PreviewAnnotation } from './store';
import type { ComposerImageAttachment } from '@studio/agent/protocol/composer-attachments';

const image = ( id: string ): ComposerImageAttachment => ( {
	id,
	kind: 'image',
	name: `${ id }.png`,
	mimeType: 'image/png',
	size: 1,
	dataBase64: 'eA==',
} );

const note = ( overrides: Partial< PreviewAnnotation > ): PreviewAnnotation => ( {
	id: 'n1',
	number: 1,
	comment: 'Make this bigger',
	images: [],
	tag: 'h1',
	path: '/',
	...overrides,
} );

describe( 'annotationSubmission', () => {
	it( 'sends a selected area with its screenshot and geometry without inventing a selector', () => {
		const area = { left: 10, top: 120, width: 300, height: 200 };
		const { prompt, options } = annotationSubmission(
			'',
			[],
			[
				note( {
					kind: 'region',
					tag: undefined,
					viewport: { width: 800, height: 600 },
					documentRect: area,
					images: [ image( 'region' ) ],
				} ),
			]
		);
		expect( prompt ).toContain( '### 1. selected area' );
		expect( prompt ).toContain( '"kind": "region"' );
		expect( prompt ).toContain( '"top": 120' );
		expect( prompt ).not.toContain( '- Selector:' );
		expect( options.visualAnnotations ).toMatchObject( [
			{ elementLabel: 'Selected area', imageIds: [ 'region' ] },
		] );
	} );

	it( 'puts the typed message first and numbers each note’s images in send order', () => {
		const { prompt, options } = annotationSubmission(
			'Also check spacing',
			[ image( 'own' ) ],
			[
				note( { images: [ image( 'first' ) ] } ),
				note( { id: 'n2', comment: '', images: [ image( 'second' ), image( 'third' ) ] } ),
			]
		);

		expect( prompt ).toMatch( /^Also check spacing\n\nThe user submitted 2 visual annotations/ );
		expect( prompt ).toContain( '- Attached images (in attachment order): 2\n' );
		expect( prompt ).toContain( '- Attached images (in attachment order): 3, 4\n' );
		expect( options.images.map( ( item ) => item.id ) ).toEqual( [
			'own',
			'first',
			'second',
			'third',
		] );
		expect( options.visualAnnotations.map( ( item ) => item.imageIds ) ).toEqual( [
			[ 'own' ],
			[ 'first' ],
			[ 'second', 'third' ],
		] );
	} );

	it( 'keeps image data and local batching state out of the prompt', () => {
		const { prompt } = annotationSubmission(
			'',
			[],
			[
				note( {
					comment: '',
					images: [ image( 'reference' ) ],
					capturedImageId: 'reference',
					staged: true,
					batched: true,
				} ),
			]
		);
		expect( prompt ).not.toContain( 'attached images 1' );
		expect( prompt ).not.toContain( 'eA==' );
		expect( prompt ).not.toContain( '"staged":' );
		expect( prompt ).not.toContain( '"batched":' );
		expect( prompt ).not.toContain( '"capturedImageId":' );
	} );

	it( 'labels a drawing and attaches its screenshot without sending raw strokes', () => {
		const { prompt, options } = annotationSubmission(
			'',
			[],
			[
				note( {
					kind: 'drawing',
					tag: undefined,
					images: [ image( 'capture' ) ],
					drawing: { color: '#3858e9', width: 3, strokes: [ [ { x: 20, y: 30 } ] ] },
				} ),
			]
		);
		expect( prompt ).toContain( '### 1. drawing' );
		expect( prompt ).toContain( '- Attached images (in attachment order): 1' );
		expect( prompt ).not.toContain( '"strokes"' );
		expect( options.visualAnnotations[ 0 ] ).toMatchObject( {
			elementLabel: 'Drawing',
			imageIds: [ 'capture' ],
		} );
	} );

	it( 'rejects empty or repeated image references', () => {
		for ( const imageIds of [ [], [ 'reference', 'reference' ] ] ) {
			expect( () =>
				validateStudioVisualAnnotations( [ { comment: '', imageIds } ], [ { id: 'reference' } ] )
			).toThrow();
		}
	} );

	it( "reads as the note count when there is no message, and names a design note's Styles value", () => {
		const { prompt, options } = annotationSubmission(
			'',
			[],
			[ note( { tag: undefined, designToken: 'var:preset|color|primary', path: undefined } ) ]
		);

		expect( options.displayMessage ).toBe( '1 annotation submitted' );
		expect( options.visualAnnotations ).toEqual( [
			expect.objectContaining( {
				comment: 'Make this bigger',
				elementLabel: 'var:preset|color|primary',
			} ),
		] );
		expect( prompt ).toContain( 'design token `var:preset|color|primary`' );
		expect( prompt ).toContain( "- Page: Design system (the site's Styles)" );
	} );

	it( 'identifies a theme design note as WordPress Global Styles in chat', () => {
		const { prompt } = annotationSubmission(
			'',
			[],
			[ note( { designToken: 'colors.accent', path: DESIGN_SYSTEM_PREVIEW_PATH } ) ]
		);
		expect( prompt ).toContain( 'Design system (WordPress Global Styles)' );
		expect( prompt ).not.toContain( 'DESIGN.md' );
	} );

	it( 'refuses more images than one message carries', () => {
		expect( () =>
			annotationSubmission(
				'',
				[],
				[ note( { images: [ 'a', 'b', 'c', 'd', 'e' ].map( image ) } ) ]
			)
		).toThrow( 'You can attach up to 4 images.' );
	} );

	it( 'names the limit when the typed message pushes the notes past it', () => {
		const notes = Array.from( { length: MAX_VISUAL_ANNOTATIONS }, ( _, index ) =>
			note( { id: `n${ index }`, number: index + 1 } )
		);

		expect( () => annotationSubmission( '', [], notes ) ).not.toThrow();
		expect( () => annotationSubmission( 'And this', [], notes ) ).toThrow(
			'You can send up to 100 annotations at once.'
		);
	} );
} );
