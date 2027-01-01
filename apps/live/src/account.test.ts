import { beforeEach, expect, it, vi } from 'vitest';
import { exportAccountData, forgetBrowserData } from './account';
import { createLiveBackend } from './backend';
import { LiveChats } from './chats';
import { kvDelete, kvGet, kvRange, kvSet, kvUpdate } from './store';

// As much of IndexedDB as the key-value store uses, over one map the store opens once.
const values = new Map< string, unknown >();
const getAllKeys = vi.fn( () => [ ...values.keys() ].sort() );
let abortDelete = false;
function memoryIndexedDb() {
	const request = ( result?: unknown ) => {
		const pending = { result } as { result: unknown; onsuccess?: () => void };
		queueMicrotask( () => pending.onsuccess?.() );
		return pending;
	};
	const keys = ( range: IDBKeyRange ) =>
		[ ...values.keys() ].filter( ( key ) => range.includes( key ) ).sort();
	const transaction = () => {
		const done: { oncomplete?: () => void; onabort?: () => void } = {};
		const removed: string[] = [];
		const store = {
			get: ( key: string ) => request( values.get( key ) ),
			put: ( value: unknown, key: string ) => request( values.set( key, value ) && undefined ),
			getAll: ( range: IDBKeyRange ) =>
				request( keys( range ).map( ( key ) => values.get( key ) ) ),
			getAllKeys: () => request( getAllKeys() ),
			delete: ( key: string | IDBKeyRange ) => {
				removed.push( ...( typeof key === 'string' ? [ key ] : keys( key ) ) );
				return request();
			},
		};
		// Completes once the requests made from its callbacks have run.
		setTimeout( () => {
			if ( removed.length && abortDelete ) {
				done.onabort?.();
				return;
			}
			removed.forEach( ( key ) => values.delete( key ) );
			done.oncomplete?.();
		} );
		return Object.assign( done, { objectStore: () => store } );
	};
	return { open: () => request( { createObjectStore: () => undefined, transaction } ) };
}

const indexedDb = memoryIndexedDb();

const base64 = ( value: unknown ) => btoa( JSON.stringify( value ) );
const row = {
	createdAt: '2026-01-01T00:00:00.000Z',
	metadata: {},
	summary: { id: 'c1', updatedAt: '2026-01-01T00:00:00.000Z' },
};
const remoteChat = ( id: string, more = {} ) => ( {
	id,
	summary: row,
	entryCount: 1,
	lease: null,
	...more,
} );

// What the service answers, by request; a test changes what it needs.
let chats: unknown[];
let answers: Record< string, ( () => unknown )[] >;
const defaults: Record< string, () => unknown > = {
	'GET /api/chats': () => ( { chats } ),
	'GET /api/settings': () => ( { settings: {} } ),
	'DELETE /api/account': () => ( { complete: true } ),
};
const requests = () =>
	vi.mocked( fetch ).mock.calls.map( ( [ path, init ] ) => `${ init?.method } ${ path }` );

beforeEach( () => {
	values.clear();
	getAllKeys.mockClear();
	abortDelete = false;
	localStorage.clear();
	chats = [];
	answers = {};
	vi.stubGlobal( 'indexedDB', indexedDb );
	vi.stubGlobal( 'IDBKeyRange', {
		bound: ( lower: string, upper: string, _lowerOpen = false, upperOpen = false ) => ( {
			includes: ( key: string ) => key >= lower && ( upperOpen ? key < upper : key <= upper ),
		} ),
		lowerBound: ( lower: string ) => ( { includes: ( key: string ) => key >= lower } ),
	} );
	vi.stubGlobal(
		'fetch',
		vi.fn( async ( path: string, { method = 'GET' }: RequestInit = {} ) => {
			const request = `${ method } ${ path }`;
			const answer = await ( answers[ request ]?.shift() ?? defaults[ request ] )?.();
			if ( answer instanceof Response ) {
				return answer;
			}
			return answer ? Response.json( answer ) : new Response( null, { status: 204 } );
		} )
	);
} );

const chatIds = async () =>
	( await kvRange< { id: string } >( 'chat:' ) ).map( ( { id } ) => id ).sort();

async function signedInBackend() {
	const events: unknown[] = [];
	const asset = { url: '', sha256: '' } as never;
	const backend = createLiveBackend( { wpCli: asset, blueprints: asset }, ( event ) =>
		events.push( event )
	);
	await backend.setSignIn( {
		token: 'made-up',
		expiresAt: Date.now() + 60_000,
		user: { id: 42, email: 'demo@example.test', displayName: 'Demo' },
	} );
	return { backend, events };
}

function readText( blob: Blob ) {
	return new Promise< string >( ( resolve ) => {
		const reader = new FileReader();
		reader.onload = () => resolve( String( reader.result ) );
		reader.readAsText( blob );
	} );
}

it( 'exports every page as one file, with the bytes of the images the service still has', async () => {
	answers[ 'GET /api/account' ] = [
		() => ( {
			chats: [
				{ id: 'c1', deleted: false, entries: [ { seq: 0 } ] },
				{ id: 'c2', deleted: false, entries: [ { seq: 0 } ] },
			],
			next: 'c2:0',
			settings: { theme: 'dark' },
			images: [
				{ hash: 'aa', size: 3, complete: true },
				{ hash: 'bb', size: 1, complete: false },
				{ hash: 'cc', size: 1, complete: true },
			],
		} ),
	];
	answers[ 'GET /api/account?after=c2:0' ] = [
		() => ( {
			chats: [
				{ id: 'c2', deleted: false, entries: [ { seq: 1 } ] },
				{ id: 'c3', deleted: true, entries: [] },
			],
			next: null,
		} ),
	];
	answers[ 'GET /api/blobs/aa' ] = [ () => new Response( new Uint8Array( [ 1, 2, 3 ] ) ) ];
	answers[ 'GET /api/blobs/cc' ] = [ () => new Response( '{}', { status: 404 } ) ];
	expect( JSON.parse( await readText( await exportAccountData() ) ) ).toEqual( {
		settings: { theme: 'dark' },
		chats: [
			{ id: 'c1', deleted: false, entries: [ { seq: 0 } ] },
			{ id: 'c2', deleted: false, entries: [ { seq: 0 }, { seq: 1 } ] },
			{ id: 'c3', deleted: true, entries: [] },
		],
		images: [
			{ hash: 'aa', size: 3, complete: true, data: 'AQID' },
			{ hash: 'bb', size: 1, complete: false },
			{ hash: 'cc', size: 1, complete: true },
		],
	} );
} );

it( 'fails the export when an image can’t be read, rather than leave it out', async () => {
	answers[ 'GET /api/account' ] = [
		() => ( {
			chats: [],
			next: null,
			settings: {},
			images: [ { hash: 'aa', size: 3, complete: true } ],
		} ),
	];
	answers[ 'GET /api/blobs/aa' ] = [ () => new Response( '{}', { status: 502 } ) ];
	await expect( exportAccountData() ).rejects.toThrow();
} );

it( 'deletes until nothing is left, then this browser’s copy, and tells every tab', async () => {
	for ( const key of [ 'chat-entry:c1:00000000', 'settings', 'image:/a.png' ] ) {
		await kvSet( key, {} );
	}
	await kvSet( 'ssh-device-key', { raw: 1 } );
	const { backend, events } = await signedInBackend();
	answers[ 'DELETE /api/account' ] = [ () => ( { complete: false } ) ];
	await backend.deleteAccountData();
	expect( requests().filter( ( request ) => request === 'DELETE /api/account' ) ).toHaveLength( 2 );
	expect( [ ...values.keys() ].sort() ).toEqual( [ 'settings', 'ssh-device-key' ] );
	expect( await kvGet( 'settings' ) ).toEqual( {} );
	expect( events.at( -1 ) ).toEqual( { type: 'data-deleted' } );
} );

it( 'deletes nothing while another browser runs a chat', async () => {
	const { backend } = await signedInBackend();
	chats = [ remoteChat( 'c1', { lease: { holder: 'other', expiresAt: Date.now() + 60_000 } } ) ];
	await expect( backend.deleteAccountData() ).rejects.toThrow( 'Stop the chats' );
	expect( requests() ).not.toContain( 'DELETE /api/account' );
} );

it( 'keeps no chat that was being read while the data was deleted', async () => {
	chats = [ remoteChat( 'c1' ) ];
	const { backend } = await signedInBackend();
	let answer = ( _value: unknown ) => {};
	answers[ 'GET /api/chats/c1/entries?after=-1' ] = [
		() => new Promise( ( resolve ) => ( answer = resolve ) ),
	];
	const reading = backend.getSession( 'c1' ).catch( () => undefined );
	await vi.waitFor( () => expect( requests().at( -1 ) ).toContain( '/entries' ) );
	answers[ 'DELETE /api/account' ] = [
		() => {
			chats = [];
			return { complete: true };
		},
	];
	await backend.deleteAccountData();
	answer( {
		parts: [ { seq: 0, part: 0, parts: 1, data: base64( { type: 'custom', id: 'e' } ) } ],
		entryCount: 1,
		more: false,
	} );
	await reading;
	expect( [ ...values.keys() ] ).toEqual( [ 'settings' ] );
} );

it( 'keeps only the sign-in of what the page stored', () => {
	const kept = { 'studio-live:wpcom': '{}', 'studio-live:tracked-sign-in': '42' };
	for ( const [ key, value ] of Object.entries( kept ) ) {
		localStorage.setItem( key, value );
	}
	localStorage.setItem( 'studio-ui-composer-draft:c1', '{"text":"Unsent"}' );
	sessionStorage.setItem( 'pending', 'A prompt' );
	forgetBrowserData();
	expect( { ...localStorage } ).toEqual( kept );
	expect( sessionStorage ).toHaveLength( 0 );
} );

it.each( [ 'chat-entry:1:', '📌', 'x\uffff', '\uffff', '' ] )(
	'deletes just the chat and the keys starting with "%s" without reading all keys',
	async ( prefix ) => {
		const keys = [
			'chat:1',
			'chat:10',
			'chat-entry:10:0',
			'chat-entry:1;',
			'settings',
			'ssh-device-key',
			'📍',
			'y',
			prefix,
			prefix + '0',
			prefix + '\uffffmore',
		];
		for ( const key of keys ) {
			await kvSet( key, key );
		}
		expect( await kvRange( prefix ) ).toEqual(
			keys.filter( ( key ) => key.startsWith( prefix ) ).sort()
		);
		await kvDelete( 'chat:1', prefix );
		expect( getAllKeys ).not.toHaveBeenCalled();
		expect( [ ...values.keys() ] ).toEqual(
			keys.filter( ( key ) => key !== 'chat:1' && ! key.startsWith( prefix ) )
		);
	}
);

it( 'rolls back an interrupted deletion and lets the next change through', async () => {
	await kvSet( 'chat:1', 'row' );
	await kvSet( 'chat-entry:1:0', 'message' );
	abortDelete = true;
	await expect( kvDelete( 'chat:1', 'chat-entry:1:' ) ).rejects.toMatchObject( {
		name: 'AbortError',
	} );
	expect( await kvGet( 'chat:1' ) ).toBe( 'row' );
	expect( await kvGet( 'chat-entry:1:0' ) ).toBe( 'message' );
	abortDelete = false;
	const drop = kvDelete( 'chat:1', 'chat-entry:1:' );
	const next = kvUpdate( 'chat:1', 'absent', ( current ) => current );
	await drop;
	expect( await next ).toBe( 'absent' );
	expect( await kvGet( 'chat-entry:1:0' ) ).toBeUndefined();
} );

it( 'drops the copies of chats another browser deleted, opened here or not', async () => {
	const live = new LiveChats( vi.fn() );
	const record = { createdAt: row.createdAt, metadata: {}, entryCount: 1, lastEntryId: null };
	await kvSet( 'chat:sent', { ...record, id: 'sent', synced: 1 } );
	await kvSet( 'chat-entry:sent:00000000', { type: 'custom' } );
	// Not sent yet, so the service can't have it.
	await kvSet( 'chat:new', { ...record, id: 'new', synced: 0, dirty: true } );
	chats = [ remoteChat( 'sent' ), remoteChat( 'unopened' ) ];
	await live.refresh();
	expect( await chatIds() ).toEqual( [ 'new', 'sent', 'unopened' ] );
	chats = [];
	await live.refresh();
	expect( await chatIds() ).toEqual( [ 'new' ] );
	expect( await kvRange( 'chat-entry:sent:' ) ).toEqual( [] );
} );

it( 'lists the chats while one is being dropped', async () => {
	const live = new LiveChats( vi.fn() );
	await kvSet( 'chat:c1', {
		id: 'c1',
		createdAt: row.createdAt,
		metadata: {},
		entryCount: 0,
		lastEntryId: null,
		synced: 1,
	} );
	await Promise.all( [ live.list(), live.refresh() ] );
	expect( await live.list() ).toEqual( [] );
	expect( [ ...values.keys() ] ).toEqual( [] );
} );
