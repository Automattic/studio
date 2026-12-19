import { TooltipPortalContainer } from '@studio/ds';
import { useScrollFade } from '@studio/ds/hooks';
import {
	useCallback,
	useImperativeHandle,
	useLayoutEffect,
	useRef,
	type ReactNode,
	type Ref,
} from 'react';
import { ActiveChatShortcuts } from '@/features/chats/chat-actions';
import {
	GalleryComposerContext,
	type GalleryDock,
} from './conversation/image-gallery/composer-context';
import { ComposerHome } from './conversation/image-gallery/gallery-composer';
import styles from './style.module.css';
import type { AiSessionSummary } from '@/data/core';

interface SessionFrameProps {
	session?: AiSessionSummary;
	header?: ReactNode;
	background?: ReactNode;
	composer?: ReactNode;
	galleryDock?: GalleryDock;
	centered?: boolean;
	scrollRef?: Ref< HTMLDivElement >;
	rootRef?: ( node: HTMLDivElement | null ) => void;
	children?: ReactNode;
}

// Lays out the chat column as fixed chrome over a full-height conversation
// scroller. The site preview panel lives in the dashboard layout's
// PanelSplitFrame, which keeps it mounted across routes.
export function SessionFrame( {
	session,
	header,
	background,
	composer,
	galleryDock,
	centered,
	scrollRef,
	rootRef: onRootNode,
	children,
}: SessionFrameProps ) {
	const scroller = useRef< HTMLDivElement >( null );
	const setFadeElement = useScrollFade< HTMLDivElement >();
	const setScroller = useCallback(
		( node: HTMLDivElement | null ) => {
			scroller.current = node;
			setFadeElement( node );
		},
		[ setFadeElement ]
	);
	useImperativeHandle( scrollRef, () => scroller.current!, [] );
	const rootRef = useRef< HTMLDivElement | null >( null );
	const headerRef = useRef< HTMLDivElement >( null );
	const composerRef = useRef< HTMLDivElement >( null );

	useLayoutEffect( () => {
		const root = rootRef.current;
		if ( ! root ) {
			return;
		}

		const updateChromeSize = () => {
			root.style.setProperty( '--header-height', `${ headerRef.current?.offsetHeight ?? 0 }px` );
			root.style.setProperty(
				'--composer-height',
				`${ composerRef.current?.offsetHeight ?? 0 }px`
			);
		};

		updateChromeSize();

		let frame = 0;
		const resizeObserver = new ResizeObserver( () => {
			cancelAnimationFrame( frame );
			frame = requestAnimationFrame( updateChromeSize );
		} );
		if ( headerRef.current ) {
			resizeObserver.observe( headerRef.current );
		}
		if ( composerRef.current ) {
			resizeObserver.observe( composerRef.current );
		}

		return () => {
			cancelAnimationFrame( frame );
			resizeObserver.disconnect();
		};
	}, [] );

	return (
		<>
			{ session ? <ActiveChatShortcuts session={ session } /> : null }
			<div
				ref={ ( node ) => {
					rootRef.current = node;
					onRootNode?.( node );
				} }
				className={ styles.root }
				data-centered={ centered || undefined }
				data-chat-frame
				onContextMenuCapture={ ( event ) => {
					if (
						( event.target as Element ).closest(
							'input, textarea, [contenteditable="true"], [data-chat-transcript]'
						)
					) {
						event.stopPropagation();
					}
				} }
			>
				{ background }
				<div
					ref={ headerRef }
					className={ styles.headerLayer }
					data-sidebar-flyout-header={ !! header || undefined }
				>
					{ header }
				</div>
				<div ref={ setScroller } className={ styles.scroll } data-chat-viewport>
					<div>
						<TooltipPortalContainer.Provider value={ scroller }>
							<GalleryComposerContext.Provider value={ galleryDock ?? null }>
								{ children }
							</GalleryComposerContext.Provider>
						</TooltipPortalContainer.Provider>
					</div>
				</div>
				{ composer ? (
					<div data-chat-composer ref={ composerRef } className={ styles.composerOuter }>
						{ galleryDock ? (
							<ComposerHome host={ galleryDock.host }>{ composer }</ComposerHome>
						) : (
							composer
						) }
					</div>
				) : null }
			</div>
		</>
	);
}
