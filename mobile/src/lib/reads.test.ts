import { expect, it, vi } from 'vitest';

const saved = new Map< string, string >();
vi.mock( '@react-native-async-storage/async-storage', () => ( {
	default: {
		getItem: async ( key: string ) => saved.get( key ) ?? null,
		setItem: async ( key: string, value: string ) => void saved.set( key, value ),
	},
} ) );
vi.mock( './site', () => ( { siteKey: ( { origin }: { origin: string } ) => origin } ) );

import { isUnread, loadReads, markRead } from './reads';

const site = { origin: 'https://a.test', cardUrl: '', name: '' };

it( 'marks a conversation unread once something is written after it was last open', async () => {
	expect( isUnread( await loadReads( site ), 'one', '2026-12-31T10:00:00Z' ) ).toBe( false );
	await markRead( site, 'one', '2026-12-31T10:00:00Z' );
	await markRead( site, 'one', '2026-12-31T09:00:00Z' );
	const reads = await loadReads( site );
	expect( isUnread( reads, 'one', '2026-12-31T10:00:00Z' ) ).toBe( false );
	expect( isUnread( reads, 'one', '2026-12-31T10:01:00Z' ) ).toBe( true );
	expect( isUnread( reads, 'two', '2026-12-31T10:01:00Z' ) ).toBe( false );
} );
