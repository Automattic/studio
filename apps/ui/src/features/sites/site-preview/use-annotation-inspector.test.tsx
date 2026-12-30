import {
	INSPECTOR_PAGE_SCRIPT,
	INSPECTOR_BRIDGE_PREFIX,
	INSPECTOR_COMMAND_EVENT,
} from '@studio/agent/protocol/inspector/page-script';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SessionUIProvider } from '@/data/use-session-ui';
import {
	annotationSubmission,
	changeAnnotation,
	editAnnotation,
	escapeAnnotations,
	getSiteAnnotations,
	getStagedAnnotations,
	pickAnnotation,
	removeAnnotations,
	setAnnotationsPreparing,
	setAnnotating,
	stageAnnotations,
} from '@/features/annotations';
import { SiteHeaderActions, SiteHeaderActionsProvider } from '@/features/sites/site-header-actions';
import { createFakeConnector, makeSite } from '@/test/fake-connector';
import { renderWithProviders } from '@/test/render';
import { SitePreview } from '.';
import type { InspectorSelection } from '@studio/agent/protocol/inspector/selection';

const REAL_USER_AGENT = window.navigator.userAgent;
const site = makeSite( { id: 'site', running: true } );

afterEach( () => {
	Object.defineProperty( window.navigator, 'userAgent', {
		value: REAL_USER_AGENT,
		configurable: true,
	} );
	vi.unstubAllGlobals();
	act( () => {
		setAnnotationsPreparing( site.id, false );
		removeAnnotations(
			site.id,
			getSiteAnnotations( site.id ).notes.map( ( note ) => note.id )
		);
		setAnnotating( site.id, false );
	} );
} );

async function setup(
	onStartAnnotating?: () => boolean,
	connector = createFakeConnector( { sites: [ site ] } )
) {
	Object.defineProperty( window.navigator, 'userAgent', {
		value: `${ REAL_USER_AGENT } Electron/38.0.0`,
		configurable: true,
	} );
	vi.stubGlobal( 'ipcApi', { clearWebviewCache: vi.fn().mockResolvedValue( undefined ) } );
	const onSendAnnotations = vi.fn();
	const view = renderWithProviders(
		<SessionUIProvider>
			<SiteHeaderActionsProvider host="panel">
				<SitePreview
					site={ site }
					path="/"
					reloadNonce={ 0 }
					onStartAnnotating={ onStartAnnotating }
					onSendAnnotations={ onSendAnnotations }
				/>
				<SiteHeaderActions site={ site } />
			</SiteHeaderActionsProvider>
		</SessionUIProvider>,
		{
			connector,
		}
	);
	await waitFor( () => expect( view.container.querySelector( 'webview' ) ).not.toBeNull() );
	const preview = view.container.querySelector( 'webview' ) as HTMLElement & {
		executeJavaScript: ReturnType< typeof vi.fn >;
	};
	Object.assign( preview, {
		loadURL: vi.fn().mockResolvedValue( undefined ),
		reload: vi.fn(),
		executeJavaScript: vi.fn().mockResolvedValue( undefined ),
		getWebContentsId: vi.fn().mockReturnValue( 7 ),
	} );
	const emit = ( type: string, details = {} ) =>
		act( () => {
			fireEvent( preview, Object.assign( new Event( type ), details ) );
		} );
	const annotate = () => screen.getByRole( 'button', { name: 'Annotate' } );
	return { ...view, preview, emit, annotate, connector, onSendAnnotations };
}

const injections = ( preview: { executeJavaScript: ReturnType< typeof vi.fn > } ) =>
	preview.executeJavaScript.mock.calls.filter( ( [ code ] ) =>
		code.startsWith( INSPECTOR_PAGE_SCRIPT )
	);

// The annotation state last mirrored into the page.
function pageState( preview: { executeJavaScript: ReturnType< typeof vi.fn > } ) {
	const code = preview.executeJavaScript.mock.calls
		.map( ( [ call ] ) => String( call ) )
		.filter( ( call ) => call.includes( INSPECTOR_COMMAND_EVENT ) && call.includes( '{ detail: ' ) )
		.at( -1 );
	return code ? JSON.parse( code.slice( code.indexOf( '{ detail: ' ) + 10, -4 ) ) : null;
}

function makeSelection( overrides: Partial< InspectorSelection > = {} ): InspectorSelection {
	return {
		id: 'selection',
		target: {
			kind: 'drawing',
			url: 'http://localhost:8881/',
			viewport: { width: 800, height: 600 },
			documentRect: { left: 20, top: 30, width: 200, height: 100 },
		},
		rect: { left: 20, top: 30, width: 200, height: 100 },
		scroll: { left: 0, top: 0 },
		drawing: { width: 3, color: '#3858e9', strokes: [ [ { x: 30, y: 40 } ] ] },
		...overrides,
	};
}

const drawButton = () =>
	within( screen.getByRole( 'group', { name: 'Annotation tools' } ) ).getByRole( 'button', {
		name: 'Draw',
	} );

describe( 'annotation inspector navigation', () => {
	const selection = {
		id: 'rectangle',
		target: {
			kind: 'region',
			url: 'http://localhost:8881/',
			viewport: { width: 800, height: 600 },
			documentRect: { left: 20, top: 30, width: 200, height: 100 },
		},
		rect: { left: 20, top: 30, width: 200, height: 100 },
		scroll: { left: 0, top: 0 },
	};
	const image = {
		id: 'capture',
		name: 'Selected area.png',
		mimeType: 'image/png' as const,
		size: 1,
		dataBase64: 'eA==',
	};

	it( 'opens a rectangle note and lets an untouched capture be dismissed without an error', async () => {
		const connector = createFakeConnector( { sites: [ site ] } );
		const capture = vi.spyOn( connector, 'captureAnnotationRegion' ).mockResolvedValue( image );
		const { emit, annotate } = await setup( undefined, connector );
		emit( 'dom-ready' );
		await waitFor( () => expect( annotate() ).toBeEnabled() );
		act( () => setAnnotating( site.id, true ) );
		emit( 'console-message', {
			message: INSPECTOR_BRIDGE_PREFIX + JSON.stringify( { type: 'selection', selection } ),
		} );
		await waitFor( () => expect( getSiteAnnotations( site.id ).notes ).toHaveLength( 1 ) );
		expect( capture ).toHaveBeenCalledWith( {
			guestId: 7,
			selection: expect.objectContaining( { id: selection.id } ),
		} );
		expect( getSiteAnnotations( site.id ) ).toMatchObject( {
			active: true,
			preparing: false,
			notes: [
				{ kind: 'region', documentRect: selection.rect, images: [ { ...image, kind: 'image' } ] },
			],
		} );
		expect( screen.getByRole( 'button', { name: 'Add annotation to batch' } ) ).toBeDisabled();
		fireEvent.click( drawButton() );
		expect( getSiteAnnotations( site.id ).notes ).toEqual( [] );
		expect( drawButton() ).toHaveAttribute( 'aria-pressed', 'true' );
		expect( screen.queryByRole( 'alert' ) ).not.toBeInTheDocument();
	} );

	it( 'adds a second area to the same composer and submits one note with both captures', async () => {
		const connector = createFakeConnector( { sites: [ site ] } );
		const secondImage = { ...image, id: 'second-capture' };
		vi.spyOn( connector, 'captureAnnotationRegion' )
			.mockResolvedValueOnce( image )
			.mockResolvedValueOnce( secondImage )
			.mockResolvedValueOnce( secondImage );
		const { emit, annotate, onSendAnnotations } = await setup( undefined, connector );
		emit( 'dom-ready' );
		await waitFor( () => expect( annotate() ).toBeEnabled() );
		fireEvent.click( annotate() );
		const select = ( region: InspectorSelection ) =>
			emit( 'console-message', {
				message:
					INSPECTOR_BRIDGE_PREFIX + JSON.stringify( { type: 'selection', selection: region } ),
			} );
		const target = { ...selection.target, kind: 'region' as const };
		select( { ...selection, target } );
		const input = await screen.findByRole( 'textbox', { name: 'Describe the change' } );
		const { editingId } = getSiteAnnotations( site.id );
		const rect = { ...selection.rect, top: 210 };
		const secondArea = {
			...selection,
			id: 'second',
			addsTo: editingId!,
			rect,
			target: { ...target, url: target.url + '#second-section', documentRect: rect },
		};
		select( secondArea );
		await screen.findByRole( 'img', { name: 'Selected area 2' } );
		expect( screen.getAllByRole( 'textbox', { name: 'Describe the change' } ) ).toEqual( [
			input,
		] );
		expect( screen.getByRole( 'button', { name: 'Add annotation to batch' } ) ).toBeDisabled();

		fireEvent.change( input, { target: { value: 'Make these two spaces the same' } } );
		const thumbnails = within( screen.getByRole( 'list', { name: 'Attachments' } ) );
		expect( thumbnails.getAllByRole( 'img' ) ).toHaveLength( 2 );
		fireEvent.click( thumbnails.getByRole( 'button', { name: 'Remove selected area' } ) );
		expect( screen.queryByRole( 'img', { name: 'Selected area 2' } ) ).not.toBeInTheDocument();
		fireEvent.paste( input, {
			clipboardData: { files: [ new File( [ 'ref' ], 'reference.png', { type: 'image/png' } ) ] },
		} );
		await screen.findByRole( 'img', { name: 'reference.png' } );
		select( { ...secondArea, id: 'second-retry' } );
		await screen.findByRole( 'img', { name: 'Selected area 2' } );
		expect( input ).toHaveValue( 'Make these two spaces the same' );

		const { notes } = getSiteAnnotations( site.id );
		expect( notes ).toHaveLength( 1 );
		expect( notes[ 0 ].images.map( ( file ) => file.name ) ).toEqual( [
			image.name,
			secondImage.name,
			'reference.png',
		] );
		const { prompt, options } = annotationSubmission( '', [], notes );
		expect( options.visualAnnotations ).toEqual( [
			expect.objectContaining( {
				comment: 'Make these two spaces the same',
				elementLabel: 'Selected areas',
				imageIds: [ image.id, secondImage.id, notes[ 0 ].images[ 2 ].id ],
			} ),
		] );
		const details = JSON.parse( prompt.split( '```json\n' )[ 1 ].split( '\n```' )[ 0 ] );
		expect( details.regions ).toEqual( [
			{ documentRect: selection.rect, viewport: target.viewport, imageNumber: 1 },
			{ documentRect: rect, viewport: target.viewport, imageNumber: 2 },
		] );
		fireEvent.click( screen.getByRole( 'button', { name: 'Add annotation to batch' } ) );
		expect( input ).not.toBeInTheDocument();
		emit( 'console-message', {
			message:
				INSPECTOR_BRIDGE_PREFIX +
				JSON.stringify( { type: 'edit', id: editingId, anchor: { left: 220, top: 30 } } ),
		} );
		const reopenedInput = await screen.findByRole( 'textbox', { name: 'Describe the change' } );
		expect( getStagedAnnotations( site.id ).map( ( note ) => note.id ) ).toEqual( [ editingId ] );
		fireEvent.keyDown( reopenedInput, { key: 'Enter', ctrlKey: true, metaKey: false } );
		expect( onSendAnnotations ).toHaveBeenCalledWith( site.id, [ editingId ] );
	} );

	it.each( [
		{ limit: 'image count', saved: 3, size: 1 },
		{ limit: 'combined size', saved: 2, size: 4 * 1024 * 1024 },
	] )( 'replaces an untouched capture at the $limit limit', async ( { saved, size } ) => {
		const connector = createFakeConnector( { sites: [ site ] } );
		const replacement = { ...image, id: 'replacement', size };
		const capture = vi
			.spyOn( connector, 'captureAnnotationRegion' )
			.mockResolvedValue( replacement );
		const { emit, annotate } = await setup( undefined, connector );
		emit( 'dom-ready' );
		await waitFor( () => expect( annotate() ).toBeEnabled() );
		const target = { ...selection.target, kind: 'region' as const };
		const savedIds: string[] = [];
		act( () => {
			setAnnotating( site.id, true );
			for ( let index = 0; index < saved; index++ ) {
				const id = pickAnnotation( site.id, target, {
					images: [ { ...image, id: `saved-${ index }`, size, kind: 'image' } ],
				} )!;
				changeAnnotation( site.id, id, { comment: 'Keep this note' } );
				stageAnnotations( site.id, [ id ], true );
				savedIds.push( id );
			}
			pickAnnotation( site.id, target, {
				images: [ { ...image, id: 'untouched', size, kind: 'image' } ],
			} );
		} );
		emit( 'console-message', {
			message: INSPECTOR_BRIDGE_PREFIX + JSON.stringify( { type: 'selection', selection } ),
		} );
		await waitFor( () =>
			expect( getSiteAnnotations( site.id ).notes.at( -1 )?.images[ 0 ].id ).toBe( replacement.id )
		);
		expect( capture ).toHaveBeenCalledOnce();
		const notes = getSiteAnnotations( site.id ).notes;
		expect( notes ).toHaveLength( saved + 1 );
		expect( notes.slice( 0, saved ).map( ( note ) => note.id ) ).toEqual( savedIds );
	} );

	it( 'preserves unfinished notes instead of capturing a different rectangle', async () => {
		const connector = createFakeConnector( { sites: [ site ] } );
		const capture = vi.spyOn( connector, 'captureAnnotationRegion' );
		const { emit, annotate } = await setup( undefined, connector );
		emit( 'dom-ready' );
		await waitFor( () => expect( annotate() ).toBeEnabled() );
		act( () => {
			setAnnotating( site.id, true );
			const id = pickAnnotation( site.id, { selector: 'h1', url: selection.target.url } )!;
			changeAnnotation( site.id, id, { comment: 'Keep this draft' } );
		} );
		emit( 'console-message', {
			message: INSPECTOR_BRIDGE_PREFIX + JSON.stringify( { type: 'selection', selection } ),
		} );
		expect( capture ).not.toHaveBeenCalled();
		expect( getSiteAnnotations( site.id ).notes ).toMatchObject( [
			{ comment: 'Keep this draft' },
		] );
		expect( getSiteAnnotations( site.id ).confirmingDiscard ).toBeTruthy();
	} );

	it( 'discards a capture completed after its page navigates', async () => {
		const connector = createFakeConnector( { sites: [ site ] } );
		let finish!: ( value: typeof image ) => void;
		vi.spyOn( connector, 'captureAnnotationRegion' ).mockImplementation(
			() =>
				new Promise( ( resolve ) => {
					finish = resolve;
				} )
		);
		const { emit, annotate } = await setup( undefined, connector );
		emit( 'dom-ready' );
		await waitFor( () => expect( annotate() ).toBeEnabled() );
		act( () => setAnnotating( site.id, true ) );
		emit( 'console-message', {
			message: INSPECTOR_BRIDGE_PREFIX + JSON.stringify( { type: 'selection', selection } ),
		} );
		emit( 'did-start-navigation', { isMainFrame: true, isInPlace: false } );
		await act( async () => finish( image ) );
		expect( getSiteAnnotations( site.id ).notes ).toEqual( [] );
		expect( getSiteAnnotations( site.id ).preparing ).toBe( false );
	} );

	it( 'keeps drawing tools in the floating toolbar and one annotation toggle in the header', async () => {
		const { emit, annotate, preview, user } = await setup();
		emit( 'dom-ready' );
		await waitFor( () => expect( annotate() ).toBeEnabled() );
		const actions = within( screen.getByRole( 'toolbar', { name: 'Preview browser controls' } ) );
		expect( actions.getAllByRole( 'button', { name: 'Annotate' } ) ).toHaveLength( 1 );
		expect( actions.queryByRole( 'button', { name: 'Draw' } ) ).not.toBeInTheDocument();
		expect(
			actions.queryByRole( 'button', { name: 'Discard annotations' } )
		).not.toBeInTheDocument();
		fireEvent.click( annotate() );
		expect( annotate() ).toHaveAttribute( 'aria-pressed', 'true' );
		expect( actions.queryByRole( 'button', { name: 'Draw' } ) ).not.toBeInTheDocument();
		expect(
			actions.queryByRole( 'button', { name: 'Discard annotations' } )
		).not.toBeInTheDocument();
		const draw = drawButton();
		const toolbar = screen.getByRole( 'group', { name: 'Annotation tools' } );
		expect( toolbar ).not.toHaveAttribute( 'inert' );
		expect( draw ).toHaveAttribute( 'aria-pressed', 'false' );
		fireEvent.click( draw );
		expect( draw ).toHaveAttribute( 'aria-pressed', 'true' );
		expect( pageState( preview ).tool ).toBe( 'draw' );
		expect( annotate() ).toHaveAttribute( 'aria-pressed', 'true' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Select' } ) );
		expect( draw ).toHaveAttribute( 'aria-pressed', 'false' );
		expect( pageState( preview ).tool ).toBe( 'select' );
		await user.hover( annotate() );
		expect( await screen.findByText( 'Stop annotating' ) ).toBeVisible();
		await user.keyboard( '{Escape}' );
		expect( annotate() ).toHaveAttribute( 'aria-pressed', 'false' );
		expect( getSiteAnnotations( site.id ).active ).toBe( false );
		expect( screen.queryByRole( 'group', { name: 'Annotation tools' } ) ).not.toBeInTheDocument();
		expect( toolbar ).toBeInTheDocument();
		expect( toolbar ).toHaveAttribute( 'inert' );
		fireEvent.click( annotate() );
		expect( screen.getByRole( 'group', { name: 'Annotation tools' } ) ).toBe( toolbar );
		expect( toolbar ).not.toHaveAttribute( 'inert' );
	} );

	it( 'switches tools with V and D in the app and preview, and shows the shortcuts in tooltips', async () => {
		const { emit, annotate, preview, user } = await setup();
		emit( 'dom-ready' );
		await waitFor( () => expect( annotate() ).toBeEnabled() );
		fireEvent.keyDown( document, { key: 'd' } );
		expect( getSiteAnnotations( site.id ).active ).toBe( false );
		fireEvent.click( annotate() );
		const draw = drawButton();
		const select = screen.getByRole( 'button', { name: 'Select' } );
		expect( draw ).toHaveAttribute( 'aria-keyshortcuts', 'd' );
		expect( select ).toHaveAttribute( 'aria-keyshortcuts', 'v' );
		await user.hover( draw );
		expect( await screen.findByText( 'D', { selector: 'kbd' } ) ).toBeVisible();
		fireEvent.keyDown( document, { key: 'd' } );
		expect( pageState( preview ).tool ).toBe( 'draw' );
		fireEvent.keyDown( document, { key: 'd' } );
		expect( draw ).toHaveAttribute( 'aria-pressed', 'true' );
		await user.hover( select );
		expect( await screen.findByText( 'V', { selector: 'kbd' } ) ).toBeVisible();
		fireEvent.keyDown( document, { key: 'v' } );
		expect( pageState( preview ).tool ).toBe( 'select' );
		const fromPreview = ( tool: string ) =>
			emit( 'console-message', {
				message: INSPECTOR_BRIDGE_PREFIX + JSON.stringify( { type: 'annotation-tool', tool } ),
			} );
		fromPreview( 'draw' );
		fromPreview( 'draw' );
		expect( draw ).toHaveAttribute( 'aria-pressed', 'true' );
		fromPreview( 'select' );
		expect( select ).toHaveAttribute( 'aria-pressed', 'true' );
		act( () => setAnnotationsPreparing( site.id, true ) );
		fireEvent.keyDown( document, { key: 'd' } );
		fromPreview( 'draw' );
		expect( pageState( preview ).tool ).toBe( 'select' );
	} );

	it( 'lets note typing keep V and D and protects the unfinished note when switching tools', async () => {
		const { emit, annotate, preview, user } = await setup();
		emit( 'dom-ready' );
		await waitFor( () => expect( annotate() ).toBeEnabled() );
		fireEvent.click( annotate() );
		emit( 'console-message', {
			message:
				INSPECTOR_BRIDGE_PREFIX +
				JSON.stringify( {
					type: 'pick',
					target: { selector: 'h1', tag: 'h1', url: site.url },
					anchor: { left: 100, top: 100 },
				} ),
		} );
		const input = await screen.findByRole( 'textbox', { name: 'Describe the change' } );
		await user.type( input, 'vivid drawing' );
		expect( input ).toHaveValue( 'vivid drawing' );
		expect( pageState( preview ).tool ).toBe( 'select' );
		fireEvent.keyDown( document, { key: 'd' } );
		expect( pageState( preview ).tool ).toBe( 'select' );
		expect( getSiteAnnotations( site.id ).notes[ 0 ].comment ).toBe( 'vivid drawing' );
		expect( screen.getByRole( 'button', { name: 'Discard' } ) ).toBeVisible();
	} );

	it( 'discards saved annotations and the current draft from the toolbar and turns annotation mode off', async () => {
		const { emit, annotate, onSendAnnotations } = await setup();
		emit( 'dom-ready' );
		await waitFor( () => expect( annotate() ).toBeEnabled() );
		fireEvent.click( annotate() );
		act( () => {
			const saved = pickAnnotation( site.id, { selector: 'h1', url: 'http://localhost:8881/' } )!;
			changeAnnotation( site.id, saved, { comment: 'Saved note' } );
			stageAnnotations( site.id, [ saved ], true );
			const draft = pickAnnotation( site.id, { selector: 'p', url: 'http://localhost:8881/' } )!;
			changeAnnotation( site.id, draft, { comment: 'Unfinished note' } );
			setAnnotationsPreparing( site.id, true );
		} );
		const discard = within( screen.getByRole( 'group', { name: 'Annotation tools' } ) ).getByRole(
			'button',
			{
				name: 'Discard annotations',
			}
		);
		expect( discard ).toBeDisabled();
		fireEvent.click( discard );
		expect( getSiteAnnotations( site.id ).notes ).toHaveLength( 2 );
		act( () => setAnnotationsPreparing( site.id, false ) );
		fireEvent.click( discard );
		expect( getSiteAnnotations( site.id ) ).toMatchObject( {
			active: false,
			notes: [],
			editingId: null,
		} );
		expect( onSendAnnotations ).not.toHaveBeenCalled();
		expect( screen.queryByRole( 'group', { name: 'Annotation tools' } ) ).not.toBeInTheDocument();
		expect(
			screen.queryByRole( 'button', { name: 'Discard annotations' } )
		).not.toBeInTheDocument();
	} );

	it( 'opens the normal note as soon as a pen stroke finishes, keeping its drawing and screenshot', async () => {
		const { connector, emit, annotate } = await setup();
		connector.captureAnnotationRegion.mockResolvedValue( {
			id: 'circle-image',
			name: 'Drawing.png',
			mimeType: 'image/png',
			size: 3,
			dataBase64: 'cG5n',
		} );
		emit( 'dom-ready' );
		await waitFor( () => expect( annotate() ).toBeEnabled() );
		fireEvent.click( annotate() );
		fireEvent.click( drawButton() );
		const selection = makeSelection( {
			id: 'circle',
			drawing: {
				color: '#3858e9',
				width: 3,
				strokes: [
					[
						{ x: 40, y: 50 },
						{ x: 180, y: 100 },
						{ x: 40, y: 50 },
					],
				],
			},
		} );
		emit( 'console-message', {
			message: INSPECTOR_BRIDGE_PREFIX + JSON.stringify( { type: 'selection', selection } ),
		} );
		await screen.findByRole( 'textbox', { name: 'Describe the change' } );
		expect( screen.queryByRole( 'img', { name: 'Drawing.png' } ) ).not.toBeInTheDocument();
		expect( connector.captureAnnotationRegion ).toHaveBeenCalledTimes( 1 );
		expect( getSiteAnnotations( site.id ).notes ).toEqual( [
			expect.objectContaining( {
				number: 1,
				kind: 'drawing',
				drawing: selection.drawing,
				images: [ expect.objectContaining( { id: 'circle-image' } ) ],
			} ),
		] );
		expect( drawButton() ).toHaveAttribute( 'aria-pressed', 'true' );
		const input = screen.getByRole( 'textbox', { name: 'Describe the change' } );
		fireEvent.change( input, { target: { value: 'Change the circled area' } } );
		fireEvent.keyDown( input, { key: 'Escape' } );
		expect( input ).toBeVisible();
		expect( screen.getByRole( 'alert' ) ).toHaveTextContent( 'Discard this annotation?' );
		expect( getSiteAnnotations( site.id ).notes[ 0 ].comment ).toBe( 'Change the circled area' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Cancel' } ) );
		fireEvent.change( input, { target: { value: '   ' } } );
		fireEvent.keyDown( input, { key: 'Escape' } );
		expect( getSiteAnnotations( site.id ) ).toMatchObject( {
			active: false,
			editingId: null,
			notes: [],
		} );
		expect(
			screen.queryByRole( 'textbox', { name: 'Describe the change' } )
		).not.toBeInTheDocument();
	} );

	it( 'refreshes only the automatic screenshot when the inspector replaces a drawing', async () => {
		const { connector, emit, annotate } = await setup();
		const image = {
			id: 'shape-image',
			name: 'Drawing.png',
			mimeType: 'image/png' as const,
			size: 3,
			dataBase64: 'cG5n',
		};
		connector.captureAnnotationRegion
			.mockResolvedValueOnce( image )
			.mockResolvedValueOnce( { ...image, id: 'freehand-image' } );
		emit( 'dom-ready' );
		await waitFor( () => expect( annotate() ).toBeEnabled() );
		fireEvent.click( annotate() );
		fireEvent.click( drawButton() );
		const originalStroke = [
			{ x: 40, y: 50 },
			{ x: 180, y: 100 },
			{ x: 45, y: 55 },
		];
		const drawing = {
			color: '#3858e9',
			width: 3,
			strokes: [
				[
					{ x: 40, y: 50 },
					{ x: 180, y: 100 },
					{ x: 40, y: 50 },
				],
			],
		};
		const selection = makeSelection( { id: 'shape', drawing: { ...drawing, originalStroke } } );
		emit( 'console-message', {
			message: INSPECTOR_BRIDGE_PREFIX + JSON.stringify( { type: 'selection', selection } ),
		} );
		const input = await screen.findByRole( 'textbox', { name: 'Describe the change' } );
		fireEvent.change( input, { target: { value: 'Keep this note' } } );
		const note = getSiteAnnotations( site.id ).notes[ 0 ];
		act( () =>
			changeAnnotation( site.id, note.id, {
				images: [ ...note.images, { ...image, id: 'manual-image', kind: 'image' } ],
			} )
		);
		emit( 'console-message', {
			message:
				INSPECTOR_BRIDGE_PREFIX +
				JSON.stringify( {
					type: 'selection',
					selection: {
						...selection,
						id: 'restored',
						replaces: note.id,
						drawing: { ...drawing, strokes: [ originalStroke ] },
					},
				} ),
		} );
		await waitFor( () => expect( connector.captureAnnotationRegion ).toHaveBeenCalledTimes( 2 ) );
		await waitFor( () =>
			expect( getSiteAnnotations( site.id ).notes[ 0 ].images[ 0 ].id ).toBe( 'freehand-image' )
		);
		expect( getSiteAnnotations( site.id ).notes ).toEqual( [
			expect.objectContaining( {
				id: note.id,
				comment: 'Keep this note',
				drawing: { ...drawing, strokes: [ originalStroke ] },
				images: [
					expect.objectContaining( { id: 'freehand-image' } ),
					expect.objectContaining( { id: 'manual-image' } ),
				],
			} ),
		] );
		expect( input ).toHaveValue( 'Keep this note' );
	} );

	it( 'opens the note for the newest drawing when another stroke finishes during capture', async () => {
		const { connector, emit, annotate } = await setup();
		const image = {
			id: 'latest-image',
			name: 'Drawing.png',
			mimeType: 'image/png' as const,
			size: 3,
			dataBase64: 'cG5n',
		};
		let finishCapture!: ( value: typeof image ) => void;
		connector.captureAnnotationRegion
			.mockImplementationOnce(
				() =>
					new Promise( ( resolve ) => {
						finishCapture = resolve;
					} )
			)
			.mockResolvedValue( image );
		emit( 'dom-ready' );
		await waitFor( () => expect( annotate() ).toBeEnabled() );
		fireEvent.click( annotate() );
		fireEvent.click( drawButton() );
		const first = makeSelection( {
			id: 'first-stroke',
			drawing: {
				color: '#3858e9',
				width: 3,
				strokes: [
					[
						{ x: 40, y: 50 },
						{ x: 180, y: 100 },
					],
				],
			},
		} );
		emit( 'console-message', {
			message: INSPECTOR_BRIDGE_PREFIX + JSON.stringify( { type: 'selection', selection: first } ),
		} );
		await waitFor( () => expect( connector.captureAnnotationRegion ).toHaveBeenCalledOnce() );
		const latest = {
			...first,
			id: 'second-stroke',
			drawing: {
				...first.drawing,
				strokes: [
					...first.drawing!.strokes,
					[
						{ x: 60, y: 70 },
						{ x: 100, y: 90 },
					],
				],
			},
		};
		emit( 'console-message', {
			message: INSPECTOR_BRIDGE_PREFIX + JSON.stringify( { type: 'selection', selection: latest } ),
		} );
		await act( async () => finishCapture( { ...image, id: 'stale-image' } ) );
		await screen.findByRole( 'textbox', { name: 'Describe the change' } );
		expect( connector.captureAnnotationRegion ).toHaveBeenCalledTimes( 2 );
		expect( getSiteAnnotations( site.id ).notes ).toEqual( [
			expect.objectContaining( {
				kind: 'drawing',
				drawing: latest.drawing,
				images: [ expect.objectContaining( { id: 'latest-image' } ) ],
			} ),
		] );
	} );

	it( 'keeps a failed drawing when switching tools without creating a second note', async () => {
		const { connector, emit, annotate } = await setup();
		connector.captureAnnotationRegion
			.mockRejectedValueOnce( new Error( 'Capture failed' ) )
			.mockResolvedValue( {
				id: 'drawing-image',
				name: 'Drawing.png',
				mimeType: 'image/png',
				size: 3,
				dataBase64: 'cG5n',
			} );
		emit( 'dom-ready' );
		await waitFor( () => expect( annotate() ).toBeEnabled() );
		fireEvent.click( annotate() );
		fireEvent.click( drawButton() );
		const selection = makeSelection( {
			id: 'drawing-selection',
			drawing: {
				color: '#3858e9',
				width: 3,
				strokes: [
					[
						{ x: 40, y: 50 },
						{ x: 180, y: 100 },
					],
					[ { x: 60, y: 70 } ],
				],
			},
		} );
		emit( 'console-message', {
			message: INSPECTOR_BRIDGE_PREFIX + JSON.stringify( { type: 'selection', selection } ),
		} );
		const select = screen.getByRole( 'button', { name: 'Select' } );
		await waitFor( () => {
			expect( connector.captureAnnotationRegion ).toHaveBeenCalledOnce();
			expect( select ).toBeEnabled();
		} );
		expect( screen.queryByRole( 'button', { name: 'Retry capture' } ) ).not.toBeInTheDocument();
		fireEvent.click( select );
		await screen.findByRole( 'textbox', { name: 'Describe the change' } );
		expect( connector.captureAnnotationRegion ).toHaveBeenCalledTimes( 2 );
		expect( getSiteAnnotations( site.id ).notes ).toEqual( [
			expect.objectContaining( {
				kind: 'drawing',
				drawing: selection.drawing,
				images: [ expect.objectContaining( { id: 'drawing-image' } ) ],
			} ),
		] );
		expect( select ).toHaveAttribute( 'aria-pressed', 'true' );
	} );

	it( 'keeps image-only drafts open until saved and marks them pending', async () => {
		const { preview, emit, annotate } = await setup();
		emit( 'dom-ready' );
		await waitFor( () => expect( annotate() ).toBeEnabled() );
		let id = '';
		act( () => {
			setAnnotating( site.id, true );
			id = pickAnnotation( site.id, { selector: 'h1', url: 'http://localhost:8881/' } )!;
			changeAnnotation( site.id, id, {
				images: [
					{
						id: 'image',
						kind: 'image',
						name: 'reference.png',
						mimeType: 'image/png',
						size: 1,
						dataBase64: 'eA==',
					},
				],
			} );
		} );
		const latestCommand = () => preview.executeJavaScript.mock.calls.at( -1 )?.[ 0 ];
		expect( latestCommand() ).toContain( '"pending":true' );
		expect( latestCommand() ).toContain( '"pendingAnnotationLabel":"Pending annotation"' );
		act( () => escapeAnnotations( site.id ) );
		expect( latestCommand() ).toContain( '"active":true' );
		expect( latestCommand() ).toContain( '"pending":true' );
		act( () => setAnnotating( site.id, true ) );
		expect( latestCommand() ).toContain( '"active":true' );
		act( () => stageAnnotations( site.id, [ id ] ) );
		expect( latestCommand() ).toContain( '"pending":false' );
		act( () => {
			editAnnotation( site.id, id );
		} );
		expect( latestCommand() ).toContain( '"pending":false' );
	} );

	it( 'shows saved markers when annotation mode is reopened from its mode toggle', async () => {
		const { preview, emit, annotate, user } = await setup();
		emit( 'dom-ready' );
		await waitFor( () => expect( annotate() ).toBeEnabled() );
		let id = '';
		act( () => {
			setAnnotating( site.id, true );
			id = pickAnnotation( site.id, { selector: 'h1', url: 'http://localhost:9010/' } )!;
			changeAnnotation( site.id, id, { comment: 'Make the heading smaller' } );
			stageAnnotations( site.id, [ id ], true );
			setAnnotating( site.id, false );
		} );
		expect( annotate() ).toHaveAccessibleDescription( '1 annotation ready to send' );
		expect( annotate().querySelector( '[data-slot="notification-dot"]' ) ).toBeInTheDocument();
		await user.click( annotate() );
		const command = preview.executeJavaScript.mock.calls.at( -1 )?.[ 0 ];
		expect( command ).toContain( '"active":true' );
		expect( command ).toContain( `"id":"${ id }"` );
		expect( command ).toContain( '"number":1' );
		expect( command ).toContain( '"pending":false' );
	} );

	it( 'asks before entering annotation mode and leaves it inactive when a provider is required', async () => {
		const onStartAnnotating = vi.fn().mockReturnValue( false );
		const { emit, annotate } = await setup( onStartAnnotating );
		emit( 'dom-ready' );
		await waitFor( () => expect( annotate() ).toBeEnabled() );
		fireEvent.click( annotate() );
		expect( onStartAnnotating ).toHaveBeenCalledOnce();
		expect( getSiteAnnotations( site.id ).active ).toBe( false );
		onStartAnnotating.mockReturnValue( true );
		fireEvent.click( annotate() );
		expect( getSiteAnnotations( site.id ).active ).toBe( true );
		fireEvent.click( annotate() );
		expect( getSiteAnnotations( site.id ).active ).toBe( false );
		expect( onStartAnnotating ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'keeps Annotate enabled during navigation and reinjects when the document is ready', async () => {
		const { preview, emit, annotate } = await setup();
		emit( 'dom-ready' );
		await waitFor( () => expect( annotate() ).toBeEnabled() );
		act( () => setAnnotating( site.id, true ) );
		emit( 'did-start-navigation', { isMainFrame: true, isInPlace: false } );
		emit( 'did-start-loading' );
		expect( annotate() ).toBeEnabled();
		expect( screen.queryByRole( 'group', { name: 'Annotation tools' } ) ).not.toBeInTheDocument();
		fireEvent.click( annotate() );
		expect( getSiteAnnotations( site.id ).active ).toBe( false );
		fireEvent.click( annotate() );
		expect( getSiteAnnotations( site.id ).active ).toBe( true );
		emit( 'dom-ready' );
		await waitFor( () => expect( annotate() ).toBeEnabled() );
		expect( getSiteAnnotations( site.id ).active ).toBe( true );
		expect( injections( preview ) ).toHaveLength( 2 );
		expect( pageState( preview ).active ).toBe( true );
	} );

	it( 'ignores an injection failure from the previous document', async () => {
		const { preview, emit, annotate } = await setup();
		let reject!: ( error: Error ) => void;
		preview.executeJavaScript.mockImplementation( ( code: string ) =>
			code.startsWith( INSPECTOR_PAGE_SCRIPT ) && ! reject
				? new Promise( ( _resolve, rejectRequest ) => {
						reject = rejectRequest;
				  } )
				: Promise.resolve( undefined )
		);
		emit( 'dom-ready' );
		emit( 'did-start-navigation', { isMainFrame: true, isInPlace: false } );
		emit( 'did-start-loading' );
		emit( 'dom-ready' );
		await waitFor( () => expect( annotate() ).toBeEnabled() );
		await act( async () => reject( new Error( 'Document destroyed' ) ) );
		expect( annotate() ).toBeEnabled();
	} );

	it( 'leaves the notes on an email or the design system out of the page', async () => {
		const { preview, emit, annotate } = await setup();
		emit( 'dom-ready' );
		await waitFor( () => expect( annotate() ).toBeEnabled() );
		act( () => setAnnotating( site.id, true ) );
		act( () => {
			pickAnnotation( site.id, {
				email: { id: 'reset.eml', subject: 'Password Reset', part: 'text', paragraph: 0 },
			} );
		} );

		await waitFor( () =>
			expect( pageState( preview ) ).toMatchObject( { active: true, editingId: null, notes: [] } )
		);
	} );
} );
