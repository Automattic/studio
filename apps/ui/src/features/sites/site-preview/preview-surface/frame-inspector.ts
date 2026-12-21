import { parseInspectorMessage } from '@studio/agent/protocol/inspector/page-script';
import { useEffect, useEffectEvent, useRef, useState, type RefObject } from 'react';
import inspectorUrl from 'virtual:frame-inspector-url';
import { useColorScheme } from '@/data/host/use-color-scheme';
import { getEmbeddedFontData } from '@studio/ds/theme';
import { toSurfaceAnchor } from '../use-preview-annotations';
import { getPageInspectorCommand } from './inspector-command';
import type { SiteAnnotations } from '@/features/annotations';
import type { InspectorEvent } from '@studio/agent/protocol/inspector/page-script';
import type { AnnotationTool } from '@studio/agent/protocol/inspector/shortcuts';

export function postToFrame( iframe: HTMLIFrameElement, message: object ) {
	iframe.contentWindow?.postMessage( message, new URL( iframe.src ).origin );
}

const scripts = new Map< string, Promise< string > >();

/**
 * Asks a frame's bridge to run one of the app's scripts, sending its code: a page on the internet
 * can't load a script from an app on this computer.
 */
export async function loadScriptMessage( src: string ) {
	if ( ! scripts.has( src ) ) {
		const code = fetch( src ).then( ( response ) => {
			if ( ! response.ok ) throw new Error( `${ src } didn’t load.` );
			return response.text();
		} );
		code.catch( () => scripts.delete( src ) );
		scripts.set( src, code );
	}
	return { type: 'studio:inspector:load', src, code: await scripts.get( src )! };
}

export interface FrameInspectorProps {
	// Whether to load the annotation inspector into the page, through the bridge
	// the site prints in it.
	inspector?: boolean;
	annotations?: SiteAnnotations;
	annotationTool?: AnnotationTool;
	clearSelection?: string;
	onInspectorReady?: ( ready: boolean ) => void;
	onInspectorEvent?: ( event: InspectorEvent ) => void;
}

/**
 * The annotation inspector in a site page that a cross-origin frame shows. The
 * page's bridge runs the code the app sends and passes its commands and reports
 * over `postMessage`; a site without the bridge never reports ready.
 */
export function useFrameInspector(
	frame: RefObject< HTMLIFrameElement | null >,
	navigationId: RefObject< number >,
	{
		inspector = false,
		annotations,
		annotationTool = 'select',
		clearSelection,
		onInspectorReady,
		onInspectorEvent,
	}: FrameInspectorProps
) {
	const [ ready, setReady ] = useState( false );
	const readyRef = useRef( false );
	const props = useRef( { inspector, onInspectorReady, onInspectorEvent } );
	useEffect( () => {
		props.current = { inspector, onInspectorReady, onInspectorEvent };
	} );
	const src = new URL( inspectorUrl, document.baseURI ).href;
	const changeReady = ( next: boolean ) => {
		if ( readyRef.current === next ) return;
		readyRef.current = next;
		setReady( next );
		props.current.onInspectorReady?.( next );
	};
	const receive = useEffectEvent( ( event: MessageEvent ) => {
		const iframe = frame.current;
		const data = event.data;
		if (
			! iframe ||
			event.source !== iframe.contentWindow ||
			event.origin !== new URL( iframe.src ).origin ||
			data?.navigationId !== navigationId.current
		)
			return;
		if ( data.type === 'studio:preview:navigating' ) {
			changeReady( false );
		} else if ( data.type === 'studio:inspector:loaded' && data.src === src ) {
			changeReady( !! data.ok && props.current.inspector );
		} else if ( data.type === 'studio:inspector:event' && readyRef.current ) {
			const parsed = parseInspectorMessage( data.message );
			if ( ! parsed ) return;
			if ( 'anchor' in parsed && parsed.anchor ) {
				const box = iframe.getBoundingClientRect();
				const scaleX = iframe.clientWidth ? box.width / iframe.clientWidth : 1;
				const scaleY = iframe.clientHeight ? box.height / iframe.clientHeight : 1;
				parsed.anchor = toSurfaceAnchor( parsed.anchor, box, scaleX, scaleY );
			}
			props.current.onInspectorEvent?.( parsed );
		}
	} );
	useEffect( () => {
		window.addEventListener( 'message', receive );
		return () => window.removeEventListener( 'message', receive );
	}, [] );

	const appColorScheme = useColorScheme();
	useEffect( () => {
		const iframe = frame.current;
		if ( ! ready || ! iframe || ! annotations ) return;
		postToFrame( iframe, {
			type: 'studio:inspector:command',
			detail: getPageInspectorCommand( annotations, iframe, annotationTool ),
		} );
	}, [ frame, annotations, annotationTool, appColorScheme, ready ] );
	useEffect( () => {
		const iframe = frame.current;
		if ( ready && iframe && clearSelection )
			postToFrame( iframe, { type: 'studio:inspector:command', detail: { clearSelection } } );
	}, [ frame, clearSelection, ready ] );

	// Each page load starts without the inspector, and asks the bridge for it.
	return function loadInspector() {
		changeReady( false );
		const iframe = frame.current;
		if ( ! inspector || ! iframe ) return;
		const font = getEmbeddedFontData(
			getComputedStyle( iframe ).getPropertyValue( '--font-sans' )
		);
		void loadScriptMessage( src ).then(
			( message ) => iframe.isConnected && postToFrame( iframe, { ...message, font } ),
			() => undefined
		);
	};
}
