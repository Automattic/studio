// pi-coding-agent's output limits (core/tools/truncate.js, MIT), whose module counts bytes with
// Node's Buffer. Keep it in step with pi's when pi changes.

export const MAX_LINES = 2000;
export const MAX_BYTES = 50 * 1024;

const encoder = new TextEncoder();

export function byteLength( text: string ): number {
	return encoder.encode( text ).length;
}

export function formatSize( bytes: number ): string {
	if ( bytes < 1024 ) {
		return `${ bytes }B`;
	}
	if ( bytes < 1024 * 1024 ) {
		return `${ ( bytes / 1024 ).toFixed( 1 ) }KB`;
	}
	return `${ ( bytes / ( 1024 * 1024 ) ).toFixed( 1 ) }MB`;
}

// Keeps whole lines from the start, up to the line and byte limits.
export function truncateHead( content: string, maxLines = MAX_LINES ) {
	const maxBytes = MAX_BYTES;
	const totalBytes = byteLength( content );
	const lines = content.length ? content.split( '\n' ) : [];
	if ( content.endsWith( '\n' ) ) {
		lines.pop();
	}
	const totalLines = lines.length;
	const result = {
		content,
		truncated: false,
		truncatedBy: null as 'lines' | 'bytes' | null,
		totalLines,
		totalBytes,
		outputLines: totalLines,
		outputBytes: totalBytes,
		lastLinePartial: false,
		firstLineExceedsLimit: false,
		maxLines,
		maxBytes,
	};
	if ( totalLines <= maxLines && totalBytes <= maxBytes ) {
		return result;
	}
	if ( byteLength( lines[ 0 ] ) > maxBytes ) {
		return {
			...result,
			content: '',
			truncated: true,
			truncatedBy: 'bytes' as const,
			outputLines: 0,
			outputBytes: 0,
			firstLineExceedsLimit: true,
		};
	}
	const kept: string[] = [];
	let keptBytes = 0;
	let truncatedBy: 'lines' | 'bytes' = 'lines';
	for ( let i = 0; i < lines.length && i < maxLines; i++ ) {
		const lineBytes = byteLength( lines[ i ] ) + ( i > 0 ? 1 : 0 );
		if ( keptBytes + lineBytes > maxBytes ) {
			truncatedBy = 'bytes';
			break;
		}
		kept.push( lines[ i ] );
		keptBytes += lineBytes;
	}
	const output = kept.join( '\n' );
	return {
		...result,
		content: output,
		truncated: true,
		truncatedBy,
		outputLines: kept.length,
		outputBytes: byteLength( output ),
	};
}
