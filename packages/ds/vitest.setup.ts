import '@testing-library/jest-dom/vitest';

if ( typeof window !== 'undefined' ) {
	// Without AnimationEvent, which jsdom lacks, React listens for `webkitAnimationEnd` instead of `animationend`.
	window.AnimationEvent ??= Event as unknown as typeof AnimationEvent;

	// An accessible name has a space between the parts of a label unless they are inline. The app lays them
	// out as flex items, but tests load no CSS modules.
	const labelParts = document.createElement( 'style' );
	labelParts.textContent = ':is( span, kbd, svg ):not( [hidden] ) { display: block; }';
	document.head.append( labelParts );

	// Replace jsdom's matchMedia with one that matches nothing and that a test can spread to override a
	// query: a MediaQueryList's methods are on its prototype.
	const noop = () => {};
	Object.defineProperty( window, 'matchMedia', {
		writable: true,
		value: ( query: string ) => ( {
			matches: false,
			media: query,
			onchange: null,
			addListener: noop,
			removeListener: noop,
			addEventListener: noop,
			removeEventListener: noop,
			dispatchEvent: () => false,
		} ),
	} );
}

// Observers jsdom lacks, which scroll fades and popups use.
if ( typeof window !== 'undefined' ) {
	class NoopObserver {
		observe() {}
		unobserve() {}
		disconnect() {}
		takeRecords() {
			return [];
		}
	}
	window.ResizeObserver ??= NoopObserver as unknown as typeof ResizeObserver;
	window.IntersectionObserver ??= NoopObserver as unknown as typeof IntersectionObserver;
}
