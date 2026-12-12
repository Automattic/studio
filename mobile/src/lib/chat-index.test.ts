import { afterEach, expect, it, vi } from 'vitest';
import { chatIndexFor } from './chat-index';
import type { WpcomSite } from './wpcom-sites';

const { storage } = vi.hoisted( () => ( { storage: new Map< string, string >() } ) );
vi.mock( '@react-native-async-storage/async-storage', () => ( {
	default: {
		getItem: async ( key: string ) => storage.get( key ) ?? null,
		setItem: async ( key: string, value: string ) => storage.set( key, value ),
	},
} ) );
vi.mock( 'expo/fetch', () => ( { fetch: vi.fn() } ) );
vi.mock( 'expo-secure-store', () => ( {} ) );

const site: WpcomSite = {
	provider: 'wpcom',
	accountId: 1,
	id: 2,
	name: 'Example',
	host: 'example.wordpress.com',
};

afterEach( () => {
	storage.clear();
	vi.useRealTimers();
} );

it( 'stores only metadata, retains the first title and lists by latest activity', async () => {
	vi.useFakeTimers().setSystemTime( 1000 );
	const { recordActivity } = chatIndexFor( site );
	const first = recordActivity!( 'one', '  First\n prompt   ' );
	vi.setSystemTime( 2000 );
	const second = recordActivity!( 'two', 'Second prompt' );
	await Promise.all( [ first, second ] );
	expect( ( await chatIndexFor( site ).list() ).map( ( row ) => row.contextId ) ).toEqual( [
		'two',
		'one',
	] );
	vi.setSystemTime( 3000 );
	await recordActivity!( 'one', 'A later message' );
	expect( JSON.parse( [ ...storage.values() ][ 0 ] ) ).toEqual( [
		{ contextId: 'one', title: 'First prompt', lastActivity: new Date( 3000 ).toISOString() },
		{ contextId: 'two', title: 'Second prompt', lastActivity: new Date( 2000 ).toISOString() },
	] );
	expect( await chatIndexFor( { ...site, accountId: 3 } ).list() ).toEqual( [] );
	expect( await chatIndexFor( { ...site, id: 4 } ).list() ).toEqual( [] );
} );
