const CHUNK = 0x8000;

export function toBase64( bytes: Uint8Array ): string {
	let binary = '';
	for ( let start = 0; start < bytes.length; start += CHUNK ) {
		binary += String.fromCharCode( ...bytes.subarray( start, start + CHUNK ) );
	}
	return btoa( binary );
}

export function fromBase64( text: string ): Uint8Array {
	return Uint8Array.from( atob( text ), ( char ) => char.charCodeAt( 0 ) );
}

// As UTF-8, keeping a byte order mark, as a Node Buffer's `toString` does.
export function toText( bytes: Uint8Array ): string {
	return new TextDecoder( 'utf-8', { ignoreBOM: true } ).decode( bytes );
}
