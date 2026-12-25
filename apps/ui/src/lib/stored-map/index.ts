import { useCallback, useState } from 'react';

function attempt< T >( run: () => T ): T | undefined {
	try {
		return run();
	} catch {
		// Storage is full or unavailable.
		return undefined;
	}
}

// Values are stored as JSON. One stored as plain text before reads back as that text.
function parse( stored: string ): unknown {
	try {
		return JSON.parse( stored );
	} catch {
		return stored;
	}
}

/**
 * A map whose values are kept in this browser's storage under `prefix`, so they outlive the page.
 * With `delayMs`, writes wait for that pause, or the page closing, for values that change on
 * every keystroke. When storage is full or unavailable, values still hold in memory.
 */
export function createStoredMap< T >(
	prefix = '',
	{ delayMs = 0, onWriteError }: { delayMs?: number; onWriteError?: () => void } = {}
) {
	const unstored = new Map< string, T >();
	let timer: ReturnType< typeof setTimeout > | undefined;

	const store = () => {
		clearTimeout( timer );
		timer = undefined;
		for ( const [ key, value ] of unstored ) {
			try {
				window.localStorage.setItem( prefix + key, JSON.stringify( value ) );
				unstored.delete( key );
			} catch {
				onWriteError?.();
			}
		}
	};
	if ( delayMs ) window.addEventListener( 'pagehide', store );

	return {
		get( key: string ): T | undefined {
			if ( unstored.has( key ) ) return unstored.get( key );
			const stored = attempt( () => window.localStorage.getItem( prefix + key ) );
			return stored == null ? undefined : ( parse( stored ) as T );
		},
		set( key: string, value: T ) {
			unstored.set( key, value );
			if ( ! delayMs ) store();
			else timer ??= setTimeout( store, delayMs );
		},
		delete( key: string ) {
			unstored.delete( key );
			attempt( () => window.localStorage.removeItem( prefix + key ) );
		},
		keys(): string[] {
			const stored =
				attempt( () =>
					Object.keys( window.localStorage )
						.filter( ( key ) => key.startsWith( prefix ) )
						.map( ( key ) => key.slice( prefix.length ) )
				) ?? [];
			return [ ...new Set( [ ...stored, ...unstored.keys() ] ) ];
		},
		clear() {
			for ( const key of this.keys() ) this.delete( key );
		},
	};
}

/** One value kept in this browser's storage; see `createStoredMap`. */
export function createStoredValue< T >( key: string ) {
	const map = createStoredMap< T >( key );
	return {
		get: () => map.get( '' ),
		set: ( value: T ) => map.set( '', value ),
		delete: () => map.delete( '' ),
	};
}

const flags = createStoredMap< boolean >();

/** A per-window boolean kept in this browser's storage; `initial` when nothing is stored. */
export function useStoredFlag( key: string, initial: boolean ) {
	const [ value, setValue ] = useState( () => {
		const stored = flags.get( key );
		return stored === undefined ? initial : stored === true;
	} );
	const update = useCallback(
		( next: boolean ) => {
			setValue( next );
			flags.set( key, next );
		},
		[ key ]
	);
	return [ value, update ] as const;
}
