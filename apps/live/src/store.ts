// A small key-value store over IndexedDB, which the page and the shared worker both open: what
// this browser keeps of the user's chats and settings, and this device's SSH key.

const DB_NAME = 'studio-live';
const STORE = 'kv';

let dbPromise: Promise< IDBDatabase > | undefined;

function openDb(): Promise< IDBDatabase > {
	dbPromise ??= new Promise( ( resolve, reject ) => {
		const request = indexedDB.open( DB_NAME, 1 );
		request.onupgradeneeded = () => request.result.createObjectStore( STORE );
		request.onsuccess = () => resolve( request.result );
		request.onerror = () => reject( request.error );
	} );
	return dbPromise;
}

async function run< T >(
	mode: IDBTransactionMode,
	operation: ( store: IDBObjectStore ) => IDBRequest
): Promise< T > {
	const db = await openDb();
	return new Promise( ( resolve, reject ) => {
		const request = operation( db.transaction( STORE, mode ).objectStore( STORE ) );
		request.onsuccess = () => resolve( request.result as T );
		request.onerror = () => reject( request.error );
	} );
}

export function kvGet< T >( key: string ): Promise< T | undefined > {
	return run< T | undefined >( 'readonly', ( store ) => store.get( key ) );
}

export async function kvSet< T >( key: string, value: T ): Promise< void > {
	await run( 'readwrite', ( store ) => store.put( value, key ) );
}

function range( prefix: string ) {
	return IDBKeyRange.bound( prefix, `${ prefix }￿` );
}

// Every value whose key starts with `prefix`, in key order.
export function kvRange< T >( prefix: string ): Promise< T[] > {
	return run< T[] >( 'readonly', ( store ) => store.getAll( range( prefix ) ) );
}

// Removes every key `keep` refuses, in one transaction.
async function removeWhere( keep: ( key: string ) => boolean ) {
	const db = await openDb();
	await new Promise< void >( ( resolve, reject ) => {
		const transaction = db.transaction( STORE, 'readwrite' );
		const store = transaction.objectStore( STORE );
		const keys = store.getAllKeys();
		keys.onsuccess = () =>
			keys.result
				.filter( ( key ) => ! keep( String( key ) ) )
				.forEach( ( key ) => store.delete( key ) );
		transaction.oncomplete = () => resolve();
		transaction.onerror = () => reject( transaction.error );
	} );
}

// Removes every key but `keep`.
export function kvClear( keep: string[] ): Promise< void > {
	return removeWhere( ( key ) => keep.includes( key ) );
}

// Changes to the same key run one after the other, so callers in one context never drop each
// other's.
const queues = new Map< string, Promise< unknown > >();
function enqueue< T >( key: string, change: () => Promise< T > ): Promise< T > {
	const next = ( queues.get( key ) ?? Promise.resolve() ).then( change );
	queues.set(
		key,
		next.catch( () => undefined )
	);
	return next;
}

// Removes the key, and every key that starts with `prefix`.
export function kvDelete( key: string, prefix: string ): Promise< void > {
	return enqueue( key, () =>
		removeWhere( ( other ) => other !== key && ! other.startsWith( prefix ) )
	);
}

// Read-modify-write for one key.
export function kvUpdate< T >(
	key: string,
	fallback: T,
	update: ( current: T ) => T | Promise< T >
): Promise< T > {
	return enqueue( key, async () => {
		const value = await update( ( await kvGet< T >( key ) ) ?? fallback );
		// Nothing to update, such as a chat that was just deleted.
		if ( value !== undefined ) {
			await kvSet( key, value );
		}
		return value;
	} );
}

// A synchronous update and its related writes commit together, or none do.
export function kvUpdateWithEntries< T >(
	key: string,
	entries: [ string, unknown ][],
	update: ( current: T | undefined ) => T | undefined
): Promise< void > {
	return enqueue( key, async () => {
		const db = await openDb();
		await new Promise< void >( ( resolve, reject ) => {
			const transaction = db.transaction( STORE, 'readwrite' );
			const store = transaction.objectStore( STORE );
			const read = store.get( key );
			read.onsuccess = () => {
				try {
					const value = update( read.result );
					if ( value === undefined ) {
						return;
					}
					for ( const [ other, entry ] of entries ) {
						store.put( entry, other );
					}
					store.put( value, key );
				} catch ( error ) {
					transaction.abort();
					reject( error );
				}
			};
			transaction.oncomplete = () => resolve();
			transaction.onabort = () =>
				reject( transaction.error ?? new DOMException( 'Update aborted', 'AbortError' ) );
		} );
	} );
}
