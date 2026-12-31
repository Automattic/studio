import type { TerminalStatus } from './types';

const STATES: readonly string[] = [ 'idle', 'working', 'done', 'blocked', 'error' ];

/**
 * Reads the payload of a Program Status Protocol report (`OSC 7501 ; pairs ST`), whose pairs are
 * `key=value` joined by `:`. Returns the state it reports, `null` when it clears the report, and
 * `undefined` for a query or a state this build doesn't know, which leaves the status as it is.
 */
export function parseProgramStatus( payload: string ): TerminalStatus | null | undefined {
	for ( const pair of payload.split( ':' ) ) {
		const [ key, value ] = pair.split( '=' );
		if ( key !== 'state' ) continue;
		if ( value === 'clear' ) return null;
		return STATES.includes( value ) ? ( value as TerminalStatus ) : undefined;
	}
	return undefined;
}

/**
 * Reads a shell's prompt mark (`OSC 133 ; mark`): `C` starts a command, `D;code` ends one, and `A`,
 * a new prompt, ends a report of work in progress. Returns as `parseProgramStatus` does.
 */
export function parsePromptMark(
	payload: string,
	current: TerminalStatus | null
): TerminalStatus | null | undefined {
	const [ mark, code ] = payload.split( ';' );
	if ( mark === 'C' ) return 'working';
	if ( mark === 'D' ) {
		if ( code === undefined || code === '' ) return null;
		return code === '0' ? 'done' : 'error';
	}
	if ( mark === 'A' && ( current === 'working' || current === 'blocked' ) ) return null;
	return undefined;
}
