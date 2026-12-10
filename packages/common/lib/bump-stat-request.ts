export function sendBumpStat( group: string, stat: string ): void {
	fetch( 'https://public-api.wordpress.com/wpcom/v2/studio-app/bump-stat', {
		method: 'POST',
		signal: AbortSignal.timeout( 5_000 ),
		headers: {
			'Content-Type': 'application/json',
		},
		body: JSON.stringify( { group, stat } ),
	} ).catch( () => {
		// Best effort: a failed request typically indicates a network issue.
	} );
}
