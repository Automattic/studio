/**
 * Opens a headed Playwright browser on a Studio site for annotating it. The
 * page gets the inspector the Desktop preview uses (markers and picking) and
 * the CLI's note editor on top. The notes live here; Send hands them to
 * `annotateInBrowser()` and closes the browser.
 */

import { randomUUID } from 'crypto';
import { __, _n, isRTL, sprintf } from '@wordpress/i18n';
import { launchChromiumWithInstall } from '@studio/agent/node/browser-utils';
import { parseWebUrl } from '@studio/agent/node/page-urls';
import {
	getStudioChatImageDecodedBytes,
	isStudioChatImageMimeType,
	STUDIO_CHAT_MAX_IMAGE_BYTES,
	STUDIO_CHAT_MAX_IMAGES,
	STUDIO_CHAT_MAX_TOTAL_IMAGE_BYTES,
	toImageDataUrl,
	type StudioChatImage,
} from '@studio/agent/protocol/chat-images';
import {
	isolatedInspectorScript,
	parseInspectorMessage,
	type InspectorEvent,
} from '@studio/agent/protocol/inspector/page-script';
import { noteEditorScript } from './note-editor';
import type { PageOptions } from '@studio/agent/node/pages';
import type { VisualAnnotation } from '@studio/agent/protocol/visual-annotations';

// A note the user left on a page, with the images they attached to it.
interface BrowserAnnotation extends VisualAnnotation {
	images: StudioChatImage[];
}

type Browser = Awaited< ReturnType< ( typeof import('playwright') )[ 'chromium' ][ 'launch' ] > >;
type Page = Awaited< ReturnType< Browser[ 'newPage' ] > >;
type CDPSession = Awaited< ReturnType< ReturnType< Page[ 'context' ] >[ 'newCDPSession' ] > >;

// The inspector and note editor run in this isolated world. Page scripts share
// its DOM but not its globals, so they can't see the bindings, and the events
// between the CLI and the scripts use names made per session.
const WORLD = '__studio-annotation-browser';
const INSPECTOR_BINDING = '__studioInspector';
const NOTE_EDITOR_BINDING = '__studioNoteEditor';

interface Anchor {
	left: number;
	top: number;
}

interface Session {
	browser: Browser;
	page: Page;
	cdp: CDPSession;
	contextId: number | null;
	inspectorEvent: string;
	noteEditorEvent: string;
	notes: BrowserAnnotation[];
	savedIds: Set< string >;
	editingId: string | null;
	anchor: Anchor | null;
	finish: ( notes: BrowserAnnotation[] | null ) => void;
}

let session: Session | null = null;
// Settles with the sent notes, or null when the user cancels or closes the
// window. Kept after the session ends, so a call that timed out still gets them.
let pending: Promise< BrowserAnnotation[] | null > | null = null;
let processExitHookInstalled = false;

const hasContent = ( note: BrowserAnnotation ) =>
	Boolean( note.comment.trim() || note.images.length );

function installProcessExitHook(): void {
	if ( processExitHookInstalled ) {
		return;
	}
	processExitHookInstalled = true;
	// Tear down the chromium process when the CLI exits so its dock icon
	// doesn't linger on macOS.
	const cleanup = () => session?.finish( null );
	process.once( 'exit', cleanup );
	process.once( 'SIGINT', cleanup );
	process.once( 'SIGTERM', cleanup );
	process.once( 'SIGHUP', cleanup );
}

async function dispatch( current: Session, event: string, detail: unknown ): Promise< void > {
	if ( current.contextId === null ) return;
	await current.cdp
		.send( 'Runtime.callFunctionOn', {
			functionDeclaration:
				'(name, detail) => { window.dispatchEvent(new CustomEvent(name, { detail })); }',
			executionContextId: current.contextId,
			arguments: [ { value: event }, { value: detail } ],
		} )
		.catch( () => undefined );
}

// `withEditor` reloads the open note into the editor, images included, so it is
// left out on the high-frequency anchor updates.
async function render( current: Session, withEditor = true ): Promise< void > {
	const { notes, editingId } = current;
	const count = notes.filter( hasContent ).length;
	const note = notes.find( ( item ) => item.id === editingId );
	await dispatch( current, current.inspectorEvent, {
		active: true,
		editingId,
		notes: notes.map( ( { id, number, selector, url, documentRect, point } ) => ( {
			id,
			number,
			selector,
			url,
			documentRect,
			point,
			pending: ! current.savedIds.has( id ),
		} ) ),
		annotationLabel: __( 'Annotation' ),
		pendingAnnotationLabel: __( 'Pending annotation' ),
		accent: '#3858e9',
		onAccent: '#eff0f2',
	} );
	if ( ! withEditor ) {
		return;
	}
	await dispatch( current, current.noteEditorEvent, {
		anchor: current.anchor,
		count,
		editing: note
			? {
					id: note.id,
					comment: note.comment,
					images: note.images.map( ( image ) => ( {
						id: image.id,
						name: image.name,
						src: toImageDataUrl( image.mimeType, image.dataBase64 ),
					} ) ),
			  }
			: null,
		labels: {
			rtl: isRTL(),
			annotation: __( 'Annotation' ),
			annotations: __( 'Annotations' ),
			placeholder: __( 'Leave a note…' ),
			attach: __( 'Attach image' ),
			remove: __( 'Delete annotation' ),
			removeImage: __( 'Remove attachment' ),
			save: __( 'Save annotation (Enter)' ),
			cancel: __( 'Cancel' ),
			send: __( 'Send' ),
			/* translators: %d: number of annotations. */
			sendCount: sprintf( _n( 'Send %d annotation', 'Send %d annotations', count ), count ),
			status: count
				? /* translators: %d: number of annotations. */
				  sprintf( _n( '%d annotation', '%d annotations', count ), count )
				: __( 'Click anything on the page to leave a note' ),
		},
	} );
}

// An empty note only exists while its editor is open.
function closeEditor( current: Session, keepId?: string ): void {
	current.notes = current.notes.filter( ( note ) => {
		if ( note.id === keepId || hasContent( note ) ) return true;
		current.savedIds.delete( note.id );
		return false;
	} );
	current.editingId = keepId ?? null;
}

function onInspectorEvent( current: Session, event: InspectorEvent ): void {
	switch ( event.type ) {
		case 'pick': {
			closeEditor( current );
			const id = randomUUID();
			const number = Math.max( 0, ...current.notes.map( ( note ) => note.number ) ) + 1;
			current.notes.push( { ...event.target, id, number, comment: '', images: [] } );
			current.editingId = id;
			current.anchor = event.anchor;
			void render( current );
			return;
		}
		case 'edit':
			closeEditor( current, event.id );
			current.anchor = event.anchor;
			void render( current );
			return;
		case 'anchor':
			if ( event.id === current.editingId ) {
				current.anchor = event.anchor;
				void dispatch( current, current.noteEditorEvent, { anchor: event.anchor } );
			}
			return;
		case 'escape':
			if ( current.editingId ) {
				closeEditor( current );
				void render( current );
			}
			return;
		case 'browser-command': {
			const { page } = current;
			const navigate =
				event.command === 'reload'
					? page.reload()
					: event.command === 'back'
					? page.goBack()
					: page.goForward();
			void navigate.catch( () => undefined );
		}
	}
}

// Keeps the images the model accepts, within one message's limits.
function acceptImages( current: Session, noteId: string, value: unknown ): StudioChatImage[] {
	const others = current.notes
		.filter( ( note ) => note.id !== noteId )
		.flatMap( ( note ) => note.images );
	let count = others.length;
	let total = others.reduce( ( sum, image ) => sum + image.size, 0 );
	const accepted: StudioChatImage[] = [];
	for ( const item of Array.isArray( value ) ? value : [] ) {
		const match =
			typeof item?.src === 'string' ? /^data:([^;,]+);base64,(.+)$/.exec( item.src ) : null;
		if ( ! match || ! isStudioChatImageMimeType( match[ 1 ] ) ) continue;
		const size = getStudioChatImageDecodedBytes( match[ 2 ] );
		if (
			count >= STUDIO_CHAT_MAX_IMAGES ||
			size > STUDIO_CHAT_MAX_IMAGE_BYTES ||
			total + size > STUDIO_CHAT_MAX_TOTAL_IMAGE_BYTES
		) {
			continue;
		}
		count++;
		total += size;
		accepted.push( {
			id: typeof item.id === 'string' ? item.id.slice( 0, 100 ) : randomUUID(),
			name: typeof item.name === 'string' ? item.name.slice( 0, 200 ) : 'image',
			mimeType: match[ 1 ],
			size,
			dataBase64: match[ 2 ],
		} );
	}
	return accepted;
}

function onEditorAction( current: Session, action: unknown ): void {
	if ( typeof action !== 'object' || action === null ) return;
	const data = action as Record< string, unknown >;
	switch ( data.type ) {
		case 'change': {
			const note = current.notes.find( ( item ) => item.id === data.id );
			if ( ! note ) return;
			if ( typeof data.comment === 'string' ) note.comment = data.comment.slice( 0, 10_000 );
			if ( 'images' in data ) {
				note.images = acceptImages( current, note.id, data.images );
				if ( note.images.length !== ( data.images as unknown[] ).length ) void render( current );
			}
			return;
		}
		case 'save':
			if (
				current.editingId &&
				current.notes.some( ( note ) => note.id === current.editingId && hasContent( note ) )
			) {
				current.savedIds.add( current.editingId );
			}
			closeEditor( current );
			void render( current );
			return;
		case 'delete':
			if ( typeof data.id === 'string' ) current.savedIds.delete( data.id );
			current.notes = current.notes.filter( ( note ) => note.id !== data.id );
			closeEditor( current );
			void render( current );
			return;
		case 'send': {
			const notes = current.notes.filter( hasContent );
			if ( notes.length ) current.finish( notes );
			return;
		}
		case 'cancel':
			current.finish( null );
	}
}

async function inject( current: Session ): Promise< void > {
	const { cdp } = current;
	const { frameTree } = await cdp.send( 'Page.getFrameTree' );
	const { executionContextId } = await cdp.send( 'Page.createIsolatedWorld', {
		frameId: frameTree.frame.id,
		worldName: WORLD,
	} );
	current.contextId = executionContextId;
	for ( const expression of [
		isolatedInspectorScript( INSPECTOR_BINDING, current.inspectorEvent ),
		noteEditorScript( NOTE_EDITOR_BINDING, current.noteEditorEvent ),
	] ) {
		await cdp.send( 'Runtime.evaluate', { expression, contextId: executionContextId } );
	}
	await render( current );
}

function onBindingCalled(
	current: Session,
	{
		name,
		payload,
		executionContextId,
	}: { name: string; payload: string; executionContextId: number }
): void {
	if ( executionContextId !== current.contextId ) return;
	if ( name === INSPECTOR_BINDING ) {
		const event = parseInspectorMessage( payload );
		if ( event ) onInspectorEvent( current, event );
	} else if ( name === NOTE_EDITOR_BINDING ) {
		let action: unknown;
		try {
			action = JSON.parse( payload );
		} catch {
			return;
		}
		onEditorAction( current, action );
	}
}

/**
 * Opens the annotation browser on `siteUrl`, or brings back the open one, and
 * blocks until the user clicks Send. Resolves to null when the user cancels or
 * closes the browser. After a timeout the browser stays open with its notes,
 * so calling this again keeps waiting. A stopped turn (`signal`) closes it, as
 * Cancel does.
 */
export async function annotateInBrowser(
	siteUrl: string,
	timeoutMs = 30 * 60 * 1000,
	options: Pick< PageOptions, 'siteCertificate' > & { signal?: AbortSignal } = {}
): Promise< BrowserAnnotation[] | null > {
	if ( session ) {
		await session.page.bringToFront().catch( () => undefined );
		await inject( session ).catch( () => undefined );
	} else if ( ! pending ) {
		await launch( siteUrl, options );
	}
	const done = pending as Promise< BrowserAnnotation[] | null >;
	const { signal } = options;
	const stop = () => session?.finish( null );
	signal?.addEventListener( 'abort', stop, { once: true } );
	let timer: NodeJS.Timeout | undefined;
	const timeout = new Promise< never >( ( _, reject ) => {
		timer = setTimeout(
			() =>
				reject(
					new Error(
						'The user has not sent annotations yet. The browser is still open: call open_annotation_browser again to keep waiting.'
					)
				),
			timeoutMs
		);
	} );
	try {
		const notes = await Promise.race( [ done, timeout ] );
		if ( pending === done ) pending = null;
		return notes;
	} finally {
		clearTimeout( timer );
		signal?.removeEventListener( 'abort', stop );
	}
}

async function launch(
	siteUrl: string,
	options: Pick< PageOptions, 'siteCertificate' >
): Promise< void > {
	parseWebUrl( siteUrl );
	const browser = await launchChromiumWithInstall(
		{
			headless: false,
			// 1280x800 fits a 13" MacBook once the macOS and Chrome chrome are
			// accounted for, so the bottom Send bar stays on screen.
			args: [ '--window-size=1280,800' ],
		},
		'the Studio annotation browser'
	);
	// `viewport: null` makes the page follow the window size, so the fixed
	// editor and bar land inside the visible region.
	const page = await browser.newPage( {
		viewport: null,
		ignoreHTTPSErrors: !! options.siteCertificate,
	} );
	const cdp = await page.context().newCDPSession( page );
	let finish: Session[ 'finish' ] = () => undefined;
	pending = new Promise( ( resolve ) => {
		let finished = false;
		finish = ( notes ) => {
			if ( finished ) return;
			finished = true;
			resolve( notes );
			if ( session?.browser === browser ) session = null;
			void browser.close().catch( () => undefined );
		};
	} );
	const current: Session = {
		browser,
		page,
		cdp,
		contextId: null,
		inspectorEvent: `__studio-inspector-${ randomUUID() }`,
		noteEditorEvent: `__studio-note-editor-${ randomUUID() }`,
		notes: [],
		savedIds: new Set(),
		editingId: null,
		anchor: null,
		finish,
	};
	session = current;

	cdp.on( 'Runtime.bindingCalled', ( event ) => onBindingCalled( current, event ) );
	await cdp.send( 'Runtime.enable' );
	for ( const name of [ INSPECTOR_BINDING, NOTE_EDITOR_BINDING ] ) {
		await cdp.send( 'Runtime.addBinding', { name, executionContextName: WORLD } );
	}
	page.on( 'domcontentloaded', () => {
		closeEditor( current );
		current.contextId = null;
		void inject( current ).catch( () => undefined );
	} );
	// Playwright's chromium has no app menu, so closing the window is how the
	// user quits it; the whole process has to go or its dock icon stays.
	page.on( 'close', () => finish( null ) );
	browser.on( 'disconnected', () => finish( null ) );
	installProcessExitHook();

	await page.goto( siteUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 } );
	// macOS chromium often opens behind the terminal.
	await page.bringToFront();
}
