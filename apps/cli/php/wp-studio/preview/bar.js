// Closed, the bar leaves a W button that brings it back. While open, the host keeps the bar's
// height at the end of the page, so the bar never covers the site's footer. A framed preview, such
// as the picture of it on WordPress Remix, shows the site alone.
( function () {
	var key = 'wp-studio-preview-bar';
	var template = document.getElementById( key );
	if ( ! template || ! document.body.attachShadow || window.top !== window.self ) return;
	var host = document.createElement( 'div' );
	var root = host.attachShadow( { mode: 'open' } );
	root.appendChild( template.content.cloneNode( true ) );
	var bar = root.querySelector( '.bar' );
	var open = root.querySelector( '.open' );
	function fit() {
		host.style.height = bar.hidden ? '0' : bar.offsetHeight + 'px';
	}
	function show( closed ) {
		bar.hidden = closed;
		open.hidden = ! closed;
		fit();
		try {
			if ( closed ) {
				localStorage.setItem( key, 'closed' );
			} else {
				localStorage.removeItem( key );
			}
		} catch ( e ) {
			// Storage can be off, as in private browsing: the bar then opens on every page.
		}
	}
	root.querySelector( '.close' ).addEventListener( 'click', function () {
		show( true );
		open.focus();
	} );
	open.addEventListener( 'click', function () {
		show( false );
	} );
	var launch = root.querySelector( '.launch' );
	if ( launch && ! launch.hasAttribute( 'data-wpcom-preview-cta' ) && navigator.sendBeacon ) {
		// Reports the click as WordPress.com's own badge does, for a WordPress.com whose script
		// doesn't look inside the bar.
		launch.addEventListener( 'click', function () {
			var data = new FormData();
			data.append( 'action', 'wpcom_preview_site_cta_clicked' );
			data.append( 'cta', 'badge' );
			var endpoint = new URL( template.dataset.ajax, window.location.origin );
			var shares = new URLSearchParams( window.location.search ).getAll( 'share' );
			if ( shares.length ) endpoint.searchParams.set( 'share', shares[ shares.length - 1 ] );
			navigator.sendBeacon( endpoint.href, data );
		} );
	}
	document.body.appendChild( host );
	var closed = false;
	try {
		closed = localStorage.getItem( key ) === 'closed';
	} catch ( e ) {
		// As above.
	}
	show( closed );
	if ( window.ResizeObserver ) new ResizeObserver( fit ).observe( bar );
} )();
