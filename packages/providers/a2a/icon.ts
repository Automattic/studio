const ICON_TYPES = /^image\/(png|jpeg|gif|webp|svg\+xml)$/;
const ICON_MAX_BYTES = 256 * 1024;

function base64( bytes: Uint8Array ): string {
	let binary = '';
	// In pieces: a call takes only so many arguments.
	for ( let offset = 0; offset < bytes.length; offset += 0x8000 ) {
		binary += String.fromCharCode( ...bytes.subarray( offset, offset + 0x8000 ) );
	}
	return btoa( binary );
}

// An agent's avatar as a data: URL, so the UI shows it without loading remote images. Undefined
// when the image can't be read. Only `trustedOrigin`, such as a local site's, may serve it without
// HTTPS.
export async function readAgentIcon(
	url: string,
	trustedOrigin?: string
): Promise< string | undefined > {
	try {
		const { origin, protocol } = new URL( url );
		if ( protocol !== 'https:' && origin !== trustedOrigin ) {
			return undefined;
		}
		const response = await fetch( url, { signal: AbortSignal.timeout( 5000 ) } );
		const type = response.headers.get( 'content-type' )?.split( ';' )[ 0 ].trim() ?? '';
		const length = Number( response.headers.get( 'content-length' ) ?? 0 );
		if ( ! response.ok || ! ICON_TYPES.test( type ) || length > ICON_MAX_BYTES ) {
			await response.body?.cancel();
			return undefined;
		}
		const bytes = new Uint8Array( await response.arrayBuffer() );
		return bytes.length > ICON_MAX_BYTES ? undefined : `data:${ type };base64,${ base64( bytes ) }`;
	} catch {
		return undefined;
	}
}
