export function decodeImageBytes( base64: string ): Uint8Array< ArrayBuffer > {
	if ( 'fromBase64' in Uint8Array && typeof Uint8Array.fromBase64 === 'function' ) {
		try {
			return Uint8Array.fromBase64( base64 );
		} catch ( error ) {
			// Let atob report malformed input as the same DOMException on every browser.
			if ( ! ( error instanceof SyntaxError ) ) throw error;
		}
	}

	const binary = atob( base64 );
	const bytes = new Uint8Array( binary.length );
	for ( let i = 0; i < binary.length; i++ ) {
		bytes[ i ] = binary.charCodeAt( i );
	}
	return bytes;
}
