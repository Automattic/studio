const CHUNK = 0x8000;

export function toBase64( bytes: Uint8Array ): string {
	if ( 'toBase64' in bytes && typeof bytes.toBase64 === 'function' ) {
		return bytes.toBase64();
	}
	if ( typeof globalThis.Buffer !== 'undefined' ) {
		return globalThis.Buffer.from( bytes.buffer, bytes.byteOffset, bytes.byteLength ).toString(
			'base64'
		);
	}

	let binary = '';
	for ( let start = 0; start < bytes.length; start += CHUNK ) {
		binary += String.fromCharCode( ...bytes.subarray( start, start + CHUNK ) );
	}
	return btoa( binary );
}

// Keep atob's validation and padding rules. Uint8Array.from materializes a large
// intermediate array when it consumes the string as an iterable.
export function fromBase64( text: string ): Uint8Array {
	const binary = atob( text );
	const bytes = new Uint8Array( binary.length );
	if ( typeof globalThis.Buffer !== 'undefined' ) {
		globalThis.Buffer.from( bytes.buffer ).write( binary, 'latin1' );
		return bytes;
	}
	for ( let i = 0; i < binary.length; i++ ) {
		bytes[ i ] = binary.charCodeAt( i );
	}
	return bytes;
}
