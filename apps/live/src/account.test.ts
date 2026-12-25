import { beforeEach, expect, it, vi } from 'vitest';
import { exportAccountData, forgetBrowserData } from './account';
import { createLiveBackend } from './backend';
import { LiveChats } from './chats';
import { kvGet, kvRange, kvSet } from './store';

// As much of IndexedDB as the key-value store uses, over one map the store opens once.
const values = new Map< string, unknown >();
function memoryIndexedDb() {
	const request = ( result?: unknown ) => {
		const pending = { result } as { result: unknown; onsuccess?: () => void };
		queueMicrotask( () => pending.onsuccess?.() );
		return pending;
	};
	const keys = ( range?: { lower: string; upper: string } ) =>
		[ ...values.keys() ]
			.filter( ( key ) => ! range || ( key >= range.lower && key <= range.upper ) )
			.sort();
	const transaction = () => {
		const done = { oncomplete: undefined as undefined | ( () => void ) };
		const store = {
			get: ( key: string ) => request( values.get( key ) ),
			put: ( value: unknown, key: string ) => request( values.set( key, value ) && undefined ),
			getAll: ( range: { lower: string; upper: string } ) =>
				request( keys( range ).map( ( key ) => values.get( key ) ) ),
			getAllKeys: () => request( keys() ),
			delete: ( key: string ) => request( values.delete( key ) && undefined ),
		};
		// Completes once the requests made from its callbacks have run.
		setTimeout( () => done.oncomplete?.() );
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
	localStorage.clear();
	chats = [];
	answers = {};
	vi.stubGlobal( 'indexedDB', indexedDb );
	vi.stubGlobal( 'IDBKeyRange', {
		bound: ( lower: string, upper: string ) => ( { lower, upper } ),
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

it( 'updates a chat summary and syncs it without rereading previous entries', async () => {
	const live = new LiveChats( vi.fn() );
	const site = { id: 'wpcom:7', name: 'My site', url: 'https://example.test' };
	const { id } = await live.create( site );
	await live.settledAll();
	answers[ `POST /api/chats/${ id }/entries` ] = [
		() => {
			throw new TypeError( 'Offline' );
		},
		() => ( { entryCount: 2 } ),
	];
	using reads = vi.spyOn( await import( './store' ), 'kvRange' );
	await live.appendCustom( id, 'studio.user_prompt', { source: 'prompt', text: 'Fix the layout' } );
	await live.settledAll();
	await live.appendCustom( id, 'studio.turn_closed', { status: 'interrupted' } );
	await live.settledAll();
	expect( reads ).not.toHaveBeenCalled();
	const [ summary ] = await live.list();
	expect( summary ).toMatchObject( {
		id,
		eventCount: 2,
		firstPrompt: 'Fix the layout',
		ownerSiteId: site.id,
		endReason: 'stopped',
	} );
	const post = vi.mocked( fetch ).mock.calls.at( -1 )![ 1 ]!;
	const body = JSON.parse( String( post.body ) );
	expect( body.parts ).toMatchObject( [ { seq: 0 }, { seq: 1 } ] );
	expect( body.summary.summary ).toEqual( summary );
	const updated = await live.updateMetadata( id, { title: 'New title' } );
	await live.settledAll();
	expect( updated ).toEqual( { ...summary, title: 'New title' } );
} );

it.each( [ 'missing', 'wrong count', 'other session', 'remote ahead' ] )(
	'rebuilds a chat summary on append when the local summary is %s',
	async ( state ) => {
		const live = new LiveChats( vi.fn() );
		const { id } = await live.create();
		await live.settledAll();
		answers[ `POST /api/chats/${ id }/entries` ] = [
			() => ( { entryCount: 1 } ),
			() => ( { entryCount: 2 } ),
		];
		await live.appendCustom( id, 'studio.user_prompt', { source: 'prompt', text: 'Original' } );
		await live.settledAll();
		const key = `chat:${ id }`;
		const current = await kvGet< { summary: object } >( key );
		const stale = {
			...current?.summary,
			id: state === 'other session' ? 'other' : id,
			eventCount: state === 'wrong count' ? 0 : 1,
			firstPrompt: 'Stale',
		};
		await kvSet( key, {
			...current,
			summary: state === 'missing' ? undefined : stale,
			remoteSummary: stale,
			remoteCount: state === 'remote ahead' ? 3 : undefined,
		} );
		await live.appendCustom( id, 'studio.turn_closed', { status: 'error' } );
		await live.settledAll();
		expect( await kvGet( key ) ).toMatchObject( {
			summary: { id, eventCount: 2, firstPrompt: 'Original', endReason: 'error' },
		} );
	}
);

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
