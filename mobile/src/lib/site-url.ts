export function siteUrl( value: string ): URL {
	let url: URL;
	try {
		url = new URL( value );
	} catch {
		throw new Error( 'Enter a valid site URL.' );
	}
	const host = url.hostname;
	const [ a, b ] = host.split( '.' ).map( Number );
	const privateIPv4 =
		/^\d+\.\d+\.\d+\.\d+$/.test( host ) &&
		( a === 10 || ( a === 172 && b >= 16 && b <= 31 ) || ( a === 192 && b === 168 ) );
	const local = host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || privateIPv4;
	if (
		url.username ||
		url.password ||
		( url.protocol !== 'https:' && ! ( url.protocol === 'http:' && local ) )
	) {
		throw new Error(
			'Use HTTPS without login details. HTTP is only allowed for local development hosts.'
		);
	}
	return url;
}
