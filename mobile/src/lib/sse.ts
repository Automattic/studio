// expo/fetch supplies the streaming body on both native platforms.
export async function* sseData(
	body: ReadableStream< Uint8Array > | null
): AsyncGenerator< string > {
	if ( ! body ) throw new Error( 'The agent did not return a response stream.' );
	const reader = body.getReader();
	const decoder = new TextDecoder();
	let buffer = '';
	try {
		while ( true ) {
			const { value, done } = await reader.read();
			buffer += done ? decoder.decode() : decoder.decode( value, { stream: true } );
			const lines = buffer.split( /\r\n|\n|\r(?!$)/ );
			buffer = lines.pop() ?? '';
			if ( done ) lines.push( buffer.replace( /\r$/, '' ) );
			for ( const line of lines ) {
				if ( line.startsWith( 'data:' ) ) {
					const data = line.slice( 5 ).trim();
					if ( data ) yield data;
				}
			}
			if ( done ) return;
		}
	} finally {
		await reader.cancel().catch( () => {} );
		reader.releaseLock();
	}
}
