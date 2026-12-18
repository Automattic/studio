import type { ReplyImage } from '@/data/image-reply';
import { useCallback, useContext, useLayoutEffect, useRef, type ReactNode } from 'react';
import { useReducedMotion } from '@studio/ds/hooks';
import { createPortal } from 'react-dom';
import { returnDuration } from './motion';
import { GalleryComposerContext } from './composer-context';
import frameStyles from '../../style.module.css';
import styles from './style.module.css';

// Keep a single portal target so the editor, draft and pending uploads stay mounted.
export function ComposerHome( { host, children }: { host: HTMLDivElement; children: ReactNode } ) {
	const mount = useCallback(
		( node: HTMLDivElement | null ) => {
			// Refresh can reattach this ref while the dialog already owns the portal.
			if ( node && ! host.isConnected ) node.appendChild( host );
		},
		[ host ]
	);
	return (
		<>
			<div ref={ mount } className={ frameStyles.column } />
			{ createPortal( children, host ) }
		</>
	);
}

function moveComposer( column: HTMLElement, from: DOMRect, to: DOMRect, open: boolean ) {
	if ( ! column.animate || ! from.width || ! to.width ) return;
	if (
		Math.abs( from.x - to.x ) < 1 &&
		Math.abs( from.width - to.width ) < 1 &&
		Math.abs( from.bottom - to.bottom ) < 1
	)
		return;
	const frame = ( rect: DOMRect ) => ( {
		width: `${ rect.width }px`,
		translate: `${ rect.x + rect.width / 2 - window.innerWidth / 2 }px ${
			rect.bottom - ( open ? to : from ).bottom
		}px`,
	} );
	// Animate layout width, not scale, so the editor and its controls keep their size.
	return column.animate( [ frame( from ), frame( to ) ], {
		duration: open ? 320 : returnDuration( column ),
		easing: open ? 'cubic-bezier(0.2, 0.8, 0, 1)' : 'cubic-bezier(0.26, 0.12, 0.18, 1)',
		fill: open ? 'none' : 'forwards',
	} );
}

export function GalleryComposer( {
	scope,
	image,
	open,
}: {
	open: boolean;
	scope?: string;
	image?: ReplyImage;
} ) {
	const { host, setTarget } = useContext( GalleryComposerContext ) ?? {};
	const reduced = useReducedMotion();
	const slot = useRef< HTMLDivElement >( null );
	const origin = useRef< HTMLElement | null >( null );
	const flight = useRef< Animation | undefined >( undefined );
	useLayoutEffect( () => {
		const home = host?.parentElement;
		const column = host?.firstElementChild;
		if ( ! setTarget || ! host || ! home || ! slot.current || ! ( column instanceof HTMLElement ) )
			return;
		origin.current = home;
		const bounds = column.getBoundingClientRect();
		home.style.setProperty( 'height', `${ home.offsetHeight }px` );
		const container = slot.current;
		container.appendChild( host );
		if ( ! reduced ) {
			flight.current = moveComposer( column, bounds, column.getBoundingClientRect(), true );
		}
		// Switching between a stacked and inline editor changes the available
		// image height mid-flight. Ease that change instead of shifting every tile.
		let observer: ResizeObserver | undefined;
		if ( flight.current ) {
			container.toggleAttribute( 'data-moving', true );
			container.style.height = `${ container.offsetHeight }px`;
			observer = new ResizeObserver( () => {
				container.style.height = `${ host.offsetHeight }px`;
			} );
			observer.observe( host );
			flight.current.onfinish = () => {
				observer?.disconnect();
				container.removeAttribute( 'data-moving' );
				container.style.removeProperty( 'height' );
			};
			flight.current.oncancel = () => observer?.disconnect();
		}
		return () => {
			observer?.disconnect();
			flight.current?.cancel();
			container.removeAttribute( 'data-moving' );
			container.style.removeProperty( 'height' );
			home.appendChild( host );
			home.style.removeProperty( 'height' );
			setTarget( null );
		};
	}, [ host, setTarget, reduced ] );
	useLayoutEffect( () => {
		const column = host?.firstElementChild;
		if ( open || reduced || ! origin.current || ! ( column instanceof HTMLElement ) ) return;
		const from = column.getBoundingClientRect();
		if ( slot.current ) {
			slot.current.toggleAttribute( 'data-moving', true );
			slot.current.style.height = `${ slot.current.offsetHeight }px`;
		}
		flight.current?.cancel();
		flight.current = moveComposer( column, from, origin.current.getBoundingClientRect(), false );
	}, [ host, open, reduced ] );
	useLayoutEffect( () => {
		if ( setTarget && slot.current ) {
			setTarget( {
				node: slot.current,
				scope,
				image: open ? image : undefined,
			} );
		}
	}, [ setTarget, scope, image, open ] );
	return host ? <div data-chat-composer ref={ slot } className={ styles.composer } /> : null;
}
