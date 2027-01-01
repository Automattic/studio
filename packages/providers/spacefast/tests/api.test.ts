import crypto from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { publishFiles } from '../api';
import { spacefastSites } from '../sites';
import type { PushFile } from '../../types';

type Call = { method: string; path: string; body?: unknown; headers: Record< string, string > };

const SPACE = '/v1/spaces/spc_1';
const getApiKey = async () => 'sfa_key';
let calls: Call[];

function sha256( content: string ) {
	return crypto.createHash( 'sha256' ).update( content ).digest( 'hex' );
}

function json( data: unknown, status = 200 ) {
	return new Response( JSON.stringify( data ), { status } );
}

function file( path: string, content: string ): PushFile {
	const bytes = new TextEncoder().encode( content );
	return { path, size: bytes.length, read: async () => bytes };
}

const files = [
	file( 'index.html', 'home' ),
	file( 'about/index.html', 'about' ),
	file( 'style.css', 'body{}' ),
];

// A fake Spacefast that asks for `about/index.html` on the first page of upload
// targets, `style.css` on the second, and reports the version ready once finalized.
function mockSpacefast( { versionId = 'ver_1' }: { versionId?: string | null } = {} ) {
	const pages = [ [ 'about/index.html' ], [ 'style.css' ], [] ];
	const uploadPage = () => {
		const paths = pages.shift() ?? [];
		return {
			summary: { upload: 2 },
			targets: paths.map( ( p ) => ( { path: p, method: 'PUT', url: `/uploads/${ p }` } ) ),
		};
	};
	vi.stubGlobal(
		'fetch',
		vi.fn( async ( url: URL, init: RequestInit ) => {
			const method = init.method ?? 'GET';
			const body =
				typeof init.body === 'string'
					? JSON.parse( init.body )
					: init.body && new TextDecoder().decode( init.body as Uint8Array );
			calls.push( {
				method,
				path: url.pathname,
				body,
				headers: ( init.headers ?? {} ) as Record< string, string >,
			} );
			if ( url.pathname === `${ SPACE }/versions` ) {
				return json( { data: { versionId, upload: versionId ? uploadPage() : null } } );
			}
			if ( url.pathname.endsWith( '/uploads/refresh' ) ) {
				return json( { data: { versionId, upload: uploadPage() } } );
			}
			if ( url.pathname.startsWith( '/uploads/' ) ) {
				return new Response( null, { status: 200 } );
			}
			if ( url.pathname.endsWith( '/finalize' ) ) {
				return json( { data: { status: 'finalizing' } } );
			}
			return json( { data: { status: 'ready', failureMessage: null } } );
		} )
	);
}

beforeEach( () => {
	calls = [];
} );

afterEach( () => {
	vi.useRealTimers();
	vi.unstubAllGlobals();
} );

describe( 'publishFiles', () => {
	it( 'uploads the files Spacefast requests, then finalizes the version live', async () => {
		mockSpacefast();
		const progress: unknown[] = [];

		expect(
			await publishFiles( getApiKey, 'spc_1', files, ( update ) => progress.push( update ) )
		).toEqual( { versionId: 'ver_1' } );

		expect( calls[ 0 ].body ).toMatchObject( {
			publishMode: 'snapshot',
			files: [
				{ path: 'about/index.html', size: 5, sha256: sha256( 'about' ) },
				{ path: 'index.html', size: 4, sha256: sha256( 'home' ) },
				{ path: 'style.css', size: 6, sha256: sha256( 'body{}' ) },
			],
		} );
		expect( calls.filter( ( call ) => call.path.startsWith( '/uploads/' ) ) ).toEqual( [
			expect.objectContaining( { path: '/uploads/about/index.html', body: 'about' } ),
			expect.objectContaining( { path: '/uploads/style.css', body: 'body{}' } ),
		] );
		expect( calls.find( ( call ) => call.path.endsWith( '/finalize' ) )?.body ).toEqual( {
			channel: 'live',
		} );
		expect( progress ).toEqual( [
			{ stage: 'uploading', percent: 0 },
			{ stage: 'uploading', percent: 50 },
			{ stage: 'uploading', percent: 100 },
			{ stage: 'finishing' },
		] );
	} );

	it( 'bounds concurrent manifest reads and reads large files alone', async () => {
		mockSpacefast( { versionId: null } );
		let active = 0;
		let peak = 0;
		const inputs = Array.from( { length: 40 }, ( _, index ) => {
			const path = String( index ).padStart( 2, '0' );
			const size = index === 20 ? 2 * 1024 * 1024 : 1;
			return {
				path,
				size,
				async read() {
					active++;
					peak = Math.max( peak, active );
					if ( index === 20 ) expect( active ).toBe( 1 );
					await Promise.resolve();
					if ( index === 20 ) expect( active ).toBe( 1 );
					active--;
					return new Uint8Array( size );
				},
			};
		} );
		await publishFiles( getApiKey, 'spc_1', inputs, () => {} );
		expect( peak ).toBeGreaterThan( 1 );
		expect( peak ).toBeLessThanOrEqual( 16 );
	} );

	it( 'finishes pending reads on failure and reports the first error in path order', async () => {
		mockSpacefast();
		const first = new Error( 'first' );
		let finished = false;
		const read = vi
			.fn< PushFile[ 'read' ] >()
			.mockImplementationOnce( async () => {
				await Promise.resolve();
				throw first;
			} )
			.mockRejectedValueOnce( new Error( 'second' ) )
			.mockImplementationOnce( async () => {
				await new Promise( ( resolve ) => setImmediate( resolve ) );
				finished = true;
				return new Uint8Array( 1 );
			} );
		const inputs = [
			...files.map( ( item ) => ( { ...item, read } ) ),
			{ path: 'video.mp4', size: 1024 * 1024, read },
		];
		await expect( publishFiles( getApiKey, 'spc_1', inputs, () => {} ) ).rejects.toBe( first );
		expect( finished ).toBe( true );
		expect( read ).toHaveBeenCalledTimes( 3 );
		expect( calls ).toEqual( [] );
	} );

	it( 'does not start another read or publish when cancelled during a read', async () => {
		mockSpacefast();
		const controller = new AbortController();
		const read = vi.fn( async () => {
			controller.abort();
			return new Uint8Array( 1 );
		} );
		const inputs = files.map( ( item ) => ( { ...item, read } ) );
		await expect(
			publishFiles( getApiKey, 'spc_1', inputs, () => {}, controller.signal )
		).rejects.toBe( controller.signal.reason );
		expect( read ).toHaveBeenCalledTimes( 1 );
		expect( calls ).toEqual( [] );
	} );

	it( 'finishes a publish that outlasts its access token with a renewed one', async () => {
		vi.useFakeTimers( { toFake: [ 'Date' ] } );
		mockSpacefast();
		const minutes = ( count: number ) => Date.now() + count * 60_000;
		const token = ( apiKey: string ) => ( {
			apiKey,
			refreshToken: 'refresh',
			accessTokenExpiresAt: minutes( 15 ),
		} );
		const renewConfig = vi.fn( async () => token( 'renewed' ) );

		await spacefastSites.push(
			token( 'first' ),
			{ id: 'spc_1', name: 'Example' },
			{ kind: 'files', files },
			{ renewConfig },
			( { progress } ) => progress === 50 && vi.setSystemTime( minutes( 16 ) )
		);

		const sent = calls
			.filter( ( call ) => call.path.startsWith( SPACE ) )
			.map( ( call ) => call.headers.Authorization );
		expect( sent ).toEqual( [ 'Bearer first', ...Array( 4 ).fill( 'Bearer renewed' ) ] );
		expect( renewConfig ).toHaveBeenCalledOnce();
	} );

	it( 'skips uploading and finalizing when nothing changed', async () => {
		mockSpacefast( { versionId: null } );

		expect( await publishFiles( getApiKey, 'spc_1', files, () => {} ) ).toEqual( {
			versionId: null,
		} );
		expect( calls.map( ( call ) => call.path ) ).toEqual( [ `${ SPACE }/versions` ] );
	} );

	it( 'retries a request that never reached Spacefast with the same idempotency key', async () => {
		mockSpacefast();
		const reachable = vi.mocked( fetch ).getMockImplementation()!;
		vi.mocked( fetch ).mockImplementationOnce( async ( _url, init ) => {
			calls.push( {
				method: 'POST',
				path: 'network-error',
				headers: ( init?.headers ?? {} ) as Record< string, string >,
			} );
			throw new TypeError( 'fetch failed' );
		} );
		vi.mocked( fetch ).mockImplementation( reachable );

		await publishFiles( getApiKey, 'spc_1', files, () => {} );

		const [ failed, retried ] = calls;
		expect( retried.path ).toBe( `${ SPACE }/versions` );
		expect( retried.headers[ 'Idempotency-Key' ] ).toBe( failed.headers[ 'Idempotency-Key' ] );
	} );

	it( 'refuses to upload a file the export does not have', async () => {
		mockSpacefast();
		await expect(
			publishFiles( getApiKey, 'spc_1', [ file( 'index.html', 'home' ) ], () => {} )
		).rejects.toThrow( "Spacefast requested a file that isn't in the export: about/index.html" );
	} );

	it( 'gives up when Spacefast keeps refusing the uploads', async () => {
		const page = {
			summary: { upload: 1 },
			targets: [ { path: 'index.html', method: 'PUT', url: '/uploads/index.html' } ],
		};
		const fetch = vi.fn( async ( url: URL ) =>
			url.pathname.startsWith( '/uploads/' )
				? new Response( null, { status: 403 } )
				: json( { data: { versionId: 'ver_1', upload: page } } )
		);
		vi.stubGlobal( 'fetch', fetch );

		await expect( publishFiles( getApiKey, 'spc_1', files, () => undefined ) ).rejects.toThrow(
			'Spacefast kept refusing the uploads.'
		);
		expect( fetch.mock.calls.length ).toBeLessThan( 10 );
	} );
} );
