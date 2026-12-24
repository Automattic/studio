/**
 * POSTs to a site's REST API through the WordPress.com Jetpack proxy. The
 * site's own status and body come back in the envelope's `code` and `body`.
 */
export async function postJetpackBridge(
	siteId: number,
	token: string,
	innerPath: string,
	innerBody?: Record< string, unknown >
): Promise< unknown > {
	const response = await fetch(
		`https://public-api.wordpress.com/rest/v1.1/jetpack-blogs/${ siteId }/rest-api?http_envelope=1&`,
		{
			method: 'POST',
			headers: {
				Authorization: `Bearer ${ token }`,
				'Content-Type': 'application/json',
			},
			body: JSON.stringify(
				innerBody
					? { path: innerPath, body: JSON.stringify( innerBody ), json: true }
					: { path: innerPath }
			),
		}
	);
	if ( ! response.ok ) {
		throw new Error( `HTTP ${ response.status }` );
	}
	return response.json();
}

/** Reads from a site's REST API through the WordPress.com Jetpack proxy: the site's own body. */
export async function getJetpackBridge(
	siteId: number,
	token: string,
	innerPath: string,
	query: Record< string, unknown >
): Promise< unknown > {
	const params = new URLSearchParams( {
		http_envelope: '1',
		path: innerPath,
		query: JSON.stringify( query ),
		json: 'true',
	} );
	const response = await fetch(
		`https://public-api.wordpress.com/rest/v1.1/jetpack-blogs/${ siteId }/rest-api/?${ params }`,
		{ headers: { Authorization: `Bearer ${ token }` } }
	);
	if ( ! response.ok ) {
		throw new Error( `HTTP ${ response.status }` );
	}
	return jetpackBridgeInnerBody( await response.json() );
}

/** The site's own response body inside a Jetpack-bridge envelope, parsed. */
export function jetpackBridgeInnerBody( envelope: unknown ): unknown {
	if ( ! envelope || typeof envelope !== 'object' ) {
		return undefined;
	}
	const { body } = envelope as { body?: unknown };
	if ( typeof body !== 'string' ) {
		return body;
	}
	try {
		return JSON.parse( body );
	} catch {
		return undefined;
	}
}
