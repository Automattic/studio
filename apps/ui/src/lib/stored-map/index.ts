const STORE_DELAY_MS = 500;

/**
 * A map whose values are also kept in this browser's storage under `prefix`, so they outlive the
 * page. Writes wait for a pause, or the page closing, since values may change on every keystroke.
 * Storage is best-effort: when it's full or unavailable, the map still holds values in memory.
 */
export function createStoredMap< T >( prefix: string ) {
	const values = new Map< string, T >();
	const unstored = new Set< string >();
	let timer: ReturnType< typeof setTimeout > | undefined;

	const attempt = ( run: () => void ) => {
		try {
			run();
		} catch {
			// Storage is full or unavailable.
		}
	};
	const store = () => {
		clearTimeout( timer );
		timer = undefined;
		for ( const key of unstored )
			attempt( () =>
				window.localStorage.setItem( prefix + key, JSON.stringify( values.get( key ) ) )
			);
		unstored.clear();
	};
	window.addEventListener( 'pagehide', store );

	return {
		get( key: string ): T | undefined {
			if ( ! values.has( key ) )
				attempt( () => {
					const stored = window.localStorage.getItem( prefix + key );
					if ( stored !== null ) values.set( key, JSON.parse( stored ) );
				} );
			return values.get( key );
		},
		set( key: string, value: T ) {
			values.set( key, value );
			unstored.add( key );
			timer ??= setTimeout( store, STORE_DELAY_MS );
		},
		delete( key: string ) {
			values.delete( key );
			unstored.delete( key );
			attempt( () => window.localStorage.removeItem( prefix + key ) );
		},
		clear() {
			for ( const key of [ ...values.keys() ] ) this.delete( key );
			attempt( () => {
				for ( const key of Object.keys( window.localStorage ) )
					if ( key.startsWith( prefix ) ) window.localStorage.removeItem( key );
			} );
		},
	};
}
