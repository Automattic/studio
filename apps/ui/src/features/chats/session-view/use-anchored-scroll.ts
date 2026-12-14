import { getMotionDuration } from '@studio/ds/theme';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

// Marks a transcript row that starts a turn: the user's prompts.
export const SCROLL_ANCHOR_ATTRIBUTE = 'data-scroll-anchor';

// Slack below the bottom edge that still counts as "at the latest message",
// so sub-pixel rounding or a barely-started scroll doesn't flash the button.
const SCROLL_AWAY_FROM_LATEST_THRESHOLD_PX = 8;

// How much of the previous message stays visible above a prompt at the top.
const ANCHOR_PEEK_PX = 64;

export function isScrolledAwayFromLatest( node: {
	scrollTop: number;
	scrollHeight: number;
	clientHeight: number;
} ): boolean {
	return (
		node.scrollHeight - node.scrollTop - node.clientHeight > SCROLL_AWAY_FROM_LATEST_THRESHOLD_PX
	);
}

// Kept outside the hook: the React Compiler lint reads a direct `scrollTop`
// store on a state-held node as a state mutation.
function scrollTo( node: HTMLElement, top: number ) {
	node.scrollTop = top;
}

function getLastAnchor( node: HTMLElement ) {
	const anchors = node.querySelectorAll< HTMLElement >( `[${ SCROLL_ANCHOR_ATTRIBUTE }]` );
	return { count: anchors.length, last: anchors[ anchors.length - 1 ] };
}

function getViewTop( node: HTMLElement, element: HTMLElement ) {
	return element.getBoundingClientRect().top - node.getBoundingClientRect().top;
}

// Open at the latest prompt and follow new content while the reader is at the end.
export function useAnchoredScroll( {
	scrollNode,
	sessionId,
	content,
	paused,
}: {
	scrollNode: HTMLElement | null;
	sessionId: string;
	// Changes whenever the transcript may have grown.
	content: unknown;
	// Holds the view still, e.g. while the agent waits on an answer.
	paused: boolean;
} ) {
	const [ isScrolledAway, setIsScrolledAway ] = useState( false );
	const outgoing = useRef< { id: string; top: number } | null >( null );
	const animation = useRef< Animation | null >( null );
	const prepareSend = useCallback(
		( id: string ) => {
			const composer = scrollNode
				?.closest( '[data-chat-frame]' )
				?.querySelector( '[data-chat-composer] [contenteditable=true]' );
			if ( composer ) outgoing.current = { id, top: composer.getBoundingClientRect().top };
		},
		[ scrollNode ]
	);
	const stateRef = useRef( {
		sessionId: '',
		anchors: 0,
		following: true,
		jumping: false,
		holding: false,
		heldTop: 0,
		heldAt: 0,
		lastTop: 0,
	} );

	const settle = useCallback( () => {
		if ( ! scrollNode ) {
			return;
		}
		let state = stateRef.current;
		const { count, last } = getLastAnchor( scrollNode );

		if ( state.sessionId !== sessionId ) {
			state = stateRef.current = {
				sessionId,
				anchors: count,
				following: true,
				jumping: false,
				holding: !! last,
				heldTop: 0,
				heldAt: 0,
				lastTop: 0,
			};
		}
		const transcript = scrollNode.querySelector< HTMLElement >( '[data-chat-transcript]' );
		const deliberate =
			!! outgoing.current &&
			outgoing.current.id === last?.dataset.messageId &&
			!! last.getClientRects().length;
		if ( transcript && ( deliberate || ! last || count !== state.anchors ) ) {
			transcript.style.minHeight = '';
			if ( deliberate && last ) {
				const style = getComputedStyle( scrollNode );
				const offset = last.getBoundingClientRect().top - transcript.getBoundingClientRect().top;
				transcript.style.minHeight =
					Math.max(
						0,
						offset +
							scrollNode.clientHeight -
							parseFloat( style.paddingTop ) -
							parseFloat( style.paddingBottom ) -
							ANCHOR_PEEK_PX
					) + 'px';
			}
		}
		const firstPrompt = state.anchors === 0 && count === 1;
		state.holding = deliberate || ( state.holding && count === state.anchors );
		state.anchors = count;
		if ( last && ( firstPrompt || state.holding ) ) {
			const insetTop = parseFloat( getComputedStyle( scrollNode ).paddingTop ) || 0;
			if ( animation.current?.playState === 'running' && ! deliberate ) return;
			const anchorTop = getViewTop( scrollNode, last ) + scrollNode.scrollTop;
			scrollTo( scrollNode, anchorTop - insetTop - ANCHOR_PEEK_PX );
			state.heldTop = scrollNode.scrollTop;
			state.heldAt = getViewTop( scrollNode, last );
			const away = isScrolledAwayFromLatest( scrollNode );
			state.following = ! away;
			setIsScrolledAway( away );
			return;
		}
		if ( state.following && ! paused ) {
			scrollTo( scrollNode, scrollNode.scrollHeight );
		} else {
			setIsScrolledAway( isScrolledAwayFromLatest( scrollNode ) );
		}
	}, [ paused, scrollNode, sessionId ] );

	useEffect( () => {
		if ( ! scrollNode ) {
			return;
		}
		const onScroll = () => {
			const away = isScrolledAwayFromLatest( scrollNode );
			const state = stateRef.current;
			// Any step up stops following, before the view is far enough from the
			// end to count as away; a streaming reply would pull it back otherwise.
			// The browser clamping at the end isn't the user.
			const top = scrollNode.scrollTop;
			const movedUp =
				top < state.lastTop && top < scrollNode.scrollHeight - scrollNode.clientHeight - 1;
			state.lastTop = top;
			// Find in page or keyboard scrolling moves the view without the
			// events below, and the prompt moves with the scroll. Scroll anchoring
			// and late layout above it move one without the other.
			const scrolled = scrollNode.scrollTop - state.heldTop;
			if ( state.holding && Math.abs( scrolled ) > 1 ) {
				const { last } = getLastAnchor( scrollNode );
				const moved = last ? getViewTop( scrollNode, last ) - state.heldAt : 0;
				state.holding = Math.abs( moved + scrolled ) > 1;
			}
			// A jump keeps the button hidden while its smooth scroll is on the way.
			if ( state.jumping && away ) {
				return;
			}
			state.jumping = false;
			state.following = ! away && ! movedUp;
			setIsScrolledAway( away );
		};
		const listening = new AbortController();
		const options = { passive: true, signal: listening.signal };
		scrollNode.addEventListener( 'scroll', onScroll, options );
		// A wheel turn up lands before its smooth scroll does.
		scrollNode.addEventListener(
			'wheel',
			( event ) => {
				if ( event.deltaY < 0 ) {
					stateRef.current.following = false;
				}
			},
			options
		);
		for ( const type of [ 'wheel', 'touchmove', 'keydown', 'pointerdown' ] ) {
			scrollNode.addEventListener(
				type,
				() => {
					animation.current?.cancel();
					outgoing.current = null;
					Object.assign( stateRef.current, { jumping: false, holding: false } );
				},
				options
			);
		}
		// Late layout (images, highlighted code) and viewport resizes move the
		// anchor without a transcript change.
		const observer = new ResizeObserver( () => settle() );
		observer.observe( scrollNode );
		for ( const child of Array.from( scrollNode.children ) ) {
			observer.observe( child );
		}
		return () => {
			listening.abort();
			observer.disconnect();
		};
	}, [ scrollNode, settle ] );

	useLayoutEffect( () => {
		settle();
	}, [ settle, content ] );

	const scrollToLatest = useCallback( () => {
		if ( ! scrollNode ) {
			return;
		}
		Object.assign( stateRef.current, { following: true, jumping: true, holding: false } );
		setIsScrolledAway( false );
		const prefersReducedMotion = window.matchMedia?.( '(prefers-reduced-motion: reduce)' ).matches;
		scrollNode.scrollTo( {
			top: scrollNode.scrollHeight,
			behavior: prefersReducedMotion ? 'auto' : 'smooth',
		} );
	}, [ scrollNode ] );

	useLayoutEffect( () => {
		const sent = outgoing.current;
		if ( ! sent || ! scrollNode ) return;
		const frame = scrollNode.closest( '[data-chat-frame]' );
		const row = frame?.querySelector< HTMLElement >(
			'[data-queue-id="' + sent.id + '"],[data-message-id="' + sent.id + '"]'
		);
		if ( ! row ) return;
		outgoing.current = null;
		if ( row.dataset.queueId ) {
			row.scrollIntoView?.( { block: 'nearest' } );
			return;
		}
		const duration = getMotionDuration( 'layout' );
		if (
			! duration ||
			! row.animate ||
			window.matchMedia?.( '(prefers-reduced-motion: reduce)' ).matches
		)
			return;
		const offset = sent.top - row.getBoundingClientRect().top;
		animation.current = row.animate(
			[
				{ transform: 'translateY(' + offset + 'px) scale(.98)', opacity: 0.25 },
				{ transform: 'none', opacity: 1 },
			],
			{ duration, easing: 'cubic-bezier(.2,.75,.25,1)' }
		);
	}, [ scrollNode, content ] );
	return { isScrolledAway, scrollToLatest, prepareSend };
}
