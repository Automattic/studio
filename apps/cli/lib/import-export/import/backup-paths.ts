import path from 'path';

export function isSafeArchivePath( file: string ): boolean {
	if ( ! file || file.includes( '\0' ) || path.win32.parse( file ).root ) {
		return false;
	}

	return file.split( /[/\\]/ ).every( ( segment ) => {
		if ( segment === '..' ) {
			return false;
		}
		// Windows may strip trailing dots and spaces or interpret a colon as a stream name.
		return process.platform !== 'win32' || segment === '.' || ! /:|[. ]$/.test( segment );
	} );
}
