import { afterEach, expect, it, vi } from 'vitest';
import { fetchSyncableSites } from '../api';

vi.mock( 'wpcom', () => ( { default: () => ( { req: { get } } ) } ) );

const get = vi.fn();
const icon = 'https://example.com/avatar.png';
const site = ( id: number, url?: string ) => ( {
	ID: id,
	name: 'Site ' + id,
	URL: 'https://example.com/' + id,
	is_deleted: false,
	is_wpcom_atomic: true,
	site_agent: true,
	site_agent_icon: url,
} );

function image( body: string ) {
	return new Response( body, { headers: { 'content-type': 'image/png' } } );
}

afterEach( () => {
	vi.unstubAllGlobals();
} );

it( 'reads each exact avatar URL once and preserves each agent in site order', async () => {
	get.mockResolvedValue( {
		sites: [ site( 1, icon ), site( 2 ), site( 3, icon + '?v=2' ), site( 4, icon ) ],
	} );
	const fetch = vi.fn().mockResolvedValueOnce( image( 'A' ) ).mockResolvedValueOnce( image( 'B' ) );
	vi.stubGlobal( 'fetch', fetch );
	const sites = await fetchSyncableSites( 'token' );
	expect( fetch.mock.calls.map( ( [ url ] ) => url ) ).toEqual( [ icon, icon + '?v=2' ] );
	expect( sites.map( ( item ) => item.agents?.[ 0 ].icon ) ).toEqual( [
		'data:image/png;base64,QQ==',
		undefined,
		'data:image/png;base64,Qg==',
		'data:image/png;base64,QQ==',
	] );
} );

it( 'omits a failed avatar for the list and retries it on the next request', async () => {
	get.mockResolvedValue( { sites: [ site( 1, icon ), site( 2, icon ) ] } );
	const fetch = vi
		.fn()
		.mockRejectedValueOnce( new Error( 'offline' ) )
		.mockResolvedValueOnce( image( 'A' ) );
	vi.stubGlobal( 'fetch', fetch );
	const first = await fetchSyncableSites( 'token' );
	expect( first.map( ( item ) => item.agents?.[ 0 ].icon ) ).toEqual( [ undefined, undefined ] );
	const second = await fetchSyncableSites( 'token' );
	expect( second.map( ( item ) => item.agents?.[ 0 ].icon ) ).toEqual( [
		'data:image/png;base64,QQ==',
		'data:image/png;base64,QQ==',
	] );
	expect( fetch ).toHaveBeenCalledTimes( 2 );
} );

it( 'keeps concurrent accounts independent', async () => {
	get.mockResolvedValue( { sites: [ site( 1, icon ), site( 2, icon ) ] } );
	const fetch = vi.fn().mockResolvedValueOnce( image( 'A' ) ).mockResolvedValueOnce( image( 'B' ) );
	vi.stubGlobal( 'fetch', fetch );
	const [ first, second ] = await Promise.all( [
		fetchSyncableSites( 'one' ),
		fetchSyncableSites( 'two' ),
	] );
	expect( fetch ).toHaveBeenCalledTimes( 2 );
	expect( first[ 0 ].agents?.[ 0 ].icon ).toBe( 'data:image/png;base64,QQ==' );
	expect( second[ 0 ].agents?.[ 0 ].icon ).toBe( 'data:image/png;base64,Qg==' );
} );
