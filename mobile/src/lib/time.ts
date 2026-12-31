export function relativeTime( value?: string | null ) {
	const timestamp = Date.parse( value ?? '' );
	if ( ! Number.isFinite( timestamp ) ) return '';
	const elapsed = Math.max( 0, Math.floor( ( Date.now() - timestamp ) / 60000 ) );
	if ( elapsed === 0 ) return 'Just now';
	if ( elapsed < 60 ) return `${ elapsed }m ago`;
	if ( elapsed < 1440 ) return `${ Math.floor( elapsed / 60 ) }h ago`;
	return `${ Math.floor( elapsed / 1440 ) }d ago`;
}

export const chatTitle = ( prompt: string ) =>
	prompt.trim().replace( /\s+/g, ' ' ).slice( 0, 100 ).trim();
