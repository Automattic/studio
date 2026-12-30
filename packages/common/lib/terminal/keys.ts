const NAMED_KEYS: Record< string, string > = {
	enter: '\r',
	tab: '\t',
	escape: '\x1b',
	space: ' ',
	backspace: '\x7f',
	delete: '\x1b[3~',
	up: '\x1b[A',
	down: '\x1b[B',
	right: '\x1b[C',
	left: '\x1b[D',
	home: '\x1b[H',
	end: '\x1b[F',
	pageup: '\x1b[5~',
	pagedown: '\x1b[6~',
};

export const KEY_NAMES = [ ...Object.keys( NAMED_KEYS ), 'ctrl+<letter>' ];

/**
 * The bytes a terminal gets for a named key (`enter`, `up`) or a control chord (`ctrl+c`). Throws
 * for a name it doesn't know, so a typo never reaches a live terminal as text.
 */
function encodeKey( key: string ): string {
	const name = key.trim().toLowerCase();
	if ( name in NAMED_KEYS ) return NAMED_KEYS[ name ];
	const chord = /^ctrl\+([a-z])$/.exec( name );
	if ( chord ) return String.fromCharCode( chord[ 1 ].charCodeAt( 0 ) - 96 );
	throw new Error( `Unknown key "${ key }". Use one of: ${ KEY_NAMES.join( ', ' ) }.` );
}

// What `text`, typed as it is, and then `keys`, pressed in order, send to a terminal.
export function encodeInput( {
	text = '',
	keys = [],
}: {
	text?: string;
	keys?: string[];
} ): string {
	return text + keys.map( encodeKey ).join( '' );
}
