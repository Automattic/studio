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

export async function kvDelete( key: string ): Promise< void > {
	await run( 'readwrite', ( store ) => store.delete( key ) );
}

function range( prefix: string ) {
	return IDBKeyRange.bound( prefix, `${ prefix }￿` );
}

// Every value whose key starts with `prefix`, in key order.
export function kvRange< T >( prefix: string ): Promise< T[] > {
	return run< T[] >( 'readonly', ( store ) => store.getAll( range( prefix ) ) );
}

export async function kvDeleteRange( prefix: string ): Promise< void > {
	await run( 'readwrite', ( store ) => store.delete( range( prefix ) ) );
}

// Read-modify-write for one key. Updates to the same key run one after the other, so callers in
// one context never drop each other's changes.
const queues = new Map< string, Promise< unknown > >();
export function kvUpdate< T >(
	key: string,
	fallback: T,
	update: ( current: T ) => T | Promise< T >
): Promise< T > {
	const previous = queues.get( key ) ?? Promise.resolve();
	const next = previous.then( async () => {
		const value = await update( ( await kvGet< T >( key ) ) ?? fallback );
		await kvSet( key, value );
		return value;
	} );
	queues.set(
		key,
		next.catch( () => undefined )
	);
	return next;
}
