// Reserve space after the footer and keep framed previews free of the bar.
( function () {
	var template = document.getElementById( 'wp-studio-preview-bar' );
	if ( ! template || ! document.body.attachShadow || window.top !== window.self ) return;
	var host = document.createElement( 'div' );
	var root = host.attachShadow( { mode: 'open' } );
	root.appendChild( template.content.cloneNode( true ) );
	var bar = root.querySelector( '.bar' );
	function fit() {
		host.style.height = bar.offsetHeight + 'px';
	}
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
	fit();
	if ( window.ResizeObserver ) new ResizeObserver( fit ).observe( bar );
} )();
