import { DESIGN_SYSTEM_PREVIEW_PATH } from '@studio/agent/protocol/chat-artifacts';
import {
	DESIGN_INSPECTOR_EVENT,
	INSPECTOR_COMMAND_EVENT,
	parseInspectorMessage,
	type InspectorEvent,
} from '@studio/agent/protocol/inspector/page-script';
import { __ } from '@wordpress/i18n';
import { useEffect, useEffectEvent, useLayoutEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import inspectorUrl from 'virtual:design-inspector-url';
import { useSiteAnnotations } from '@/features/annotations';
import { forwardCommandPaletteShortcut, isShortcut } from '@/lib/keyboard';
import { getInspectorCommand } from '../site-preview/preview-surface/inspector-command';
import styles from './style.module.css';
import type { AnnotationTool } from '@studio/agent/protocol/inspector/shortcuts';

export interface DesignAnnotationProps {
	active?: boolean;
	tool?: AnnotationTool;
	clearSelection?: string;
	onInspectorEvent?: ( event: InspectorEvent ) => void;
}

export function designTarget( key: string, label: string, value?: string, token?: string ) {
	return {
		'data-annotation-target': key,
		'data-design-token': token,
		'data-annotation-label': value ? `${ label }: ${ value }` : label,
	};
}

export function AnnotationFrame( {
	photo = false,
	children,
	fontsUrl,
	siteId,
	path,
	active,
	tool = 'select',
	clearSelection,
	onInspectorEvent,
	onReadyChange,
}: DesignAnnotationProps & {
	photo?: boolean;
	children: ReactNode;
	fontsUrl?: string | null;
	siteId: string;
	path: string;
	onReadyChange?: ( ready: boolean ) => void;
} ) {
	const annotations = useSiteAnnotations( siteId );
	const [ frame, setFrame ] = useState< HTMLIFrameElement | null >( null );
	const [ ready, setReady ] = useState( false );
	const doc = frame?.contentDocument;
	const win = frame?.contentWindow;

	const sync = useEffectEvent( () => {
		if ( ! frame || ! win || ! doc ) return;
		const notes = annotations.notes
			.filter(
				( note ) => photo || note.path === 'DESIGN.md' || note.path === DESIGN_SYSTEM_PREVIEW_PATH
			)
			.map( ( note ) => ( {
				...note,
				url: doc.URL,
				selector:
					note.selector ??
					( note.targetKey
						? `[data-annotation-target="${ CSS.escape( note.targetKey ) }"]`
						: undefined ),
			} ) );
		const detail = getInspectorCommand(
			{ ...annotations, active: !! active && annotations.active, notes },
			frame,
			tool
		);
		if ( photo ) {
			for ( const [ index, note ] of detail.notes.entries() ) {
				const original = notes[ index ];
				const viewport = original.viewport;
				if ( ! viewport ) continue;
				const scale = frame.clientWidth / viewport.width;
				const scaled = ( rect: NonNullable< typeof note.documentRect >, ratio = scale ) => ( {
					left: rect.left * ratio,
					top: rect.top * ratio,
					width: rect.width * ratio,
					height: rect.height * ratio,
				} );
				if ( note.documentRect ) note.documentRect = scaled( note.documentRect );
				if ( note.regionMarker )
					note.regionMarker = {
						left: note.regionMarker.left * scale,
						top: note.regionMarker.top * scale,
					};
				note.regions?.forEach( ( area, i ) => {
					area.documentRect = scaled(
						area.documentRect,
						frame.clientWidth / ( original.regions?.[ i ].viewport.width ?? viewport.width )
					);
				} );
				if ( note.drawing ) {
					const resize = ( stroke: { x: number; y: number }[] ) =>
						stroke.map( ( p ) => ( { x: p.x * scale, y: p.y * scale } ) );
					note.drawing = {
						...note.drawing,
						strokes: note.drawing.strokes.map( resize ),
						originalStroke: note.drawing.originalStroke && resize( note.drawing.originalStroke ),
					};
				}
			}
		}
		detail.fontFamily = getComputedStyle( frame ).getPropertyValue( '--font-sans' ).trim();
		win.dispatchEvent( new CustomEvent( INSPECTOR_COMMAND_EVENT, { detail } ) );
	} );
	const receive = useEffectEvent( ( message: Event ) => {
		if ( ! active || ! frame || ! doc ) return;
		const event = parseInspectorMessage(
			( message as CustomEvent ).detail,
			frame.getBoundingClientRect()
		);
		if ( ! event ) return;
		if ( photo ) {
			if ( event.type === 'selection' && event.selection ) event.selection.target.path = path;
			if ( event.type === 'pick' ) event.target = { ...event.target, path };
		} else if ( event.type === 'pick' ) {
			const element =
				event.target.selector &&
				doc
					.querySelector( event.target.selector )
					?.closest< HTMLElement >( '[data-annotation-target]' );
			event.target = {
				...event.target,
				url: undefined,
				path,
				targetKey: element ? element.dataset.annotationTarget : undefined,
				designToken: element ? element.dataset.designToken : undefined,
				nearbyText: element ? element.dataset.annotationLabel : event.target.nearbyText,
			};
		} else if ( event.type === 'selection' && event.selection ) {
			const { left, top, width, height } = event.selection.rect;
			const tokenAt = ( x: number, y: number ) =>
				doc.elementFromPoint( x, y )?.closest< HTMLElement >( '[data-design-token]' );
			const token = tokenAt( left, top );
			if ( token && token === tokenAt( left + width - 1, top + height - 1 ) ) {
				event.selection.target.designToken = token.dataset.designToken;
				event.selection.target.nearbyText = token.dataset.annotationLabel;
			}
			event.selection.target.path = path;
			event.selection.target.url = DESIGN_SYSTEM_PREVIEW_PATH;
		}
		onInspectorEvent?.( event );
	} );
	useLayoutEffect( () => {
		if ( ! doc || ! win || ! frame ) return;
		const sheets = Array.from(
			document.head.querySelectorAll( 'style, link[rel="stylesheet"]' ),
			( node ) => node.cloneNode( true )
		);
		doc.head.append( ...sheets );
		const copyTheme = () => {
			for ( const attr of Array.from( document.documentElement.attributes ) )
				doc.documentElement.setAttribute( attr.name, attr.value );
			sync();
		};
		copyTheme();
		const observer = new MutationObserver( copyTheme );
		observer.observe( document.documentElement, { attributes: true } );
		doc.documentElement.style.setProperty( 'overflow', 'auto' );
		doc.body.setAttribute( 'style', 'display:block;margin:0;height:auto;overflow:visible' );
		const resize = photo ? new ResizeObserver( () => sync() ) : null;
		if ( photo ) {
			doc.documentElement.style.setProperty( 'overflow', 'hidden' );
			doc.body.style.setProperty( 'height', '100%' );
			resize?.observe( frame );
		}
		const script = doc.createElement( 'script' );
		script.src = new URL( inspectorUrl, document.baseURI ).href;
		script.onload = () => {
			setReady( true );
			onReadyChange?.( true );
		};
		const onKeyDown = ( event: KeyboardEvent ) => {
			if ( event.defaultPrevented || event.repeat || ! isShortcut( event, 'k' ) ) return;
			event.preventDefault();
			forwardCommandPaletteShortcut( frame );
		};
		doc.addEventListener( 'keydown', onKeyDown );
		win.addEventListener( DESIGN_INSPECTOR_EVENT, receive );
		doc.head.append( script );
		return () => {
			resize?.disconnect();
			observer.disconnect();
			doc.removeEventListener( 'keydown', onKeyDown );
			win.removeEventListener( DESIGN_INSPECTOR_EVENT, receive );
			( win as Window & { __studioInspectorDispose?: () => void } ).__studioInspectorDispose?.();
			script.onload = null;
			script.remove();
			sheets.forEach( ( node ) => node.parentNode?.removeChild( node ) );
			setReady( false );
			onReadyChange?.( false );
		};
	}, [ doc, win, frame, onReadyChange, photo ] );
	useEffect( () => {
		if ( ! doc || ! fontsUrl ) return;
		const link = doc.createElement( 'link' );
		link.rel = 'stylesheet';
		link.href = fontsUrl;
		doc.head.append( link );
		return () => link.remove();
	}, [ doc, fontsUrl ] );
	useEffect( () => {
		if ( ready ) sync();
	}, [ ready, active, annotations, tool, path ] );
	useEffect( () => {
		if ( ready && clearSelection )
			win?.dispatchEvent(
				new CustomEvent( INSPECTOR_COMMAND_EVENT, { detail: { clearSelection } } )
			);
	}, [ ready, win, clearSelection ] );
	return (
		<>
			<iframe
				className={ styles.frame }
				title={ photo ? __( 'Annotate image' ) : __( 'Design System' ) }
				ref={ setFrame }
				data-design-annotation-frame={ photo ? undefined : true }
				data-annotation-surface={ photo || undefined }
			/>
			{ doc && createPortal( children, doc.body ) }
		</>
	);
}

export { AnnotationFrame as DesignAnnotationFrame };
