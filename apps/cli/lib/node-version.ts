/**
 * The message for a Node.js older than the CLI supports, or undefined when it is new enough.
 * It is in English and depends on nothing: bootstrap shows it before it loads the CLI's code,
 * which an old Node.js cannot parse.
 */
export function getUnsupportedNodeMessage( current: string, minimum: string ): string | undefined {
	const parse = ( version: string ) =>
		version
			.replace( /^v/, '' )
			.split( '.' )
			.map( ( part ) => parseInt( part, 10 ) || 0 );
	const currentParts = parse( current );
	const minimumParts = parse( minimum );
	for ( let index = 0; index < 3; index++ ) {
		const difference = ( currentParts[ index ] ?? 0 ) - ( minimumParts[ index ] ?? 0 );
		if ( difference > 0 ) {
			return undefined;
		}
		if ( difference < 0 ) {
			return `Studio CLI requires Node.js ${ minimum } or newer. You are running ${ current }.\nUpgrade Node.js and run this command again.\nDownload: https://nodejs.org/en/download`;
		}
	}
	return undefined;
}
