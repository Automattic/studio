import { listPreviews } from '@studio/providers/wpcom/browser';
import { describe, expect, it, vi } from 'vitest';
import { creationError, isUnlaunchedPreview, mergeSites, PreviewCreationRefused } from './sites';
import type { PreviewSite } from '@studio/providers';
import type { SyncSite } from '@studio/providers/wpcom/browser';

vi.mock( '@studio/providers/wpcom/browser', async ( original ) => ( {
	...( await original< typeof import('@studio/providers/wpcom/browser') >() ),
	listPreviews: vi.fn(),
} ) );

const site = ( id: number, name: string ) =>
	( { id, name, url: `https://${ name }.example`, syncSupport: 'syncable' } ) as SyncSite;
const preview = ( id: number, originId: string | undefined, expiresAt: number ): PreviewSite => ( {
	id,
	name: `preview-${ id }.example`,
	url: `https://preview-${ id }.example`,
	expiresAt,
	originId,
	launchUrl: `https://wordpress.com/launch/${ id }`,
} );

describe( 'isUnlaunchedPreview', () => {
	it( 'checks again after launch and defaults to live approvals when the lookup fails', async () => {
		vi.mocked( listPreviews )
			.mockResolvedValueOnce( [ preview( 2, 'cloud:abc', Date.now() + 60_000 ) ] )
			.mockResolvedValueOnce( [] )
			.mockRejectedValueOnce( new Error( 'Offline' ) );

		expect( await isUnlaunchedPreview( 'token', 'wpcom:2' ) ).toBe( true );
		expect( await isUnlaunchedPreview( 'token', 'wpcom:2' ) ).toBe( false );
		expect( await isUnlaunchedPreview( 'token', 'wpcom:2' ) ).toBe( false );
	} );

	it( 'requires a matching, unexpired preview made here', async () => {
		vi.mocked( listPreviews ).mockResolvedValue( [
			preview( 1, 'cloud:abc', Date.now() + 60_000 ),
			preview( 2, 'cloud:def', Date.now() - 1 ),
			preview( 3, 'local-site-id', Date.now() + 60_000 ),
		] );
		for ( const site of [ 'ssh:1', 'wpcom:2', 'wpcom:3', 'wpcom:4' ] ) {
			expect( await isUnlaunchedPreview( 'token', site ) ).toBe( false );
		}
	} );
} );

describe( 'mergeSites', () => {
	const now = 1_000_000;

	it( 'marks the previews made here and leaves out the ones another Studio made', () => {
		const merged = mergeSites(
			[ site( 1, 'blog' ), site( 2, 'mine' ), site( 3, 'desktop' ) ],
			[ preview( 2, 'cloud:abc', now + 5000 ), preview( 3, 'local-site-id', now + 5000 ) ],
			now
		);
		expect( merged.map( ( { id, preview: info } ) => [ id, info ] ) ).toEqual( [
			[ 1, undefined ],
			[ 2, { expiresAt: now + 5000, expired: false, launchUrl: 'https://wordpress.com/launch/2' } ],
		] );
	} );

	it( 'keeps a preview WordPress.com no longer serves, as expired', () => {
		const [ gone ] = mergeSites( [], [ preview( 4, 'cloud:def', now - 1 ) ], now );
		expect( gone ).toMatchObject( { id: 4, preview: { expired: true } } );
	} );
} );

describe( 'creationError', () => {
	it( 'says why WordPress.com refused a new site, and leaves other errors as they are', () => {
		const refused = new Error( 'Failed to create preview site', {
			cause: { error: 'preview_site_rate_limited', message: 'Too many preview sites.' },
		} );
		expect( creationError( refused ) ).toBeInstanceOf( PreviewCreationRefused );
		expect( creationError( refused ) ).toHaveProperty(
			'message',
			expect.stringContaining( 'in an hour' )
		);
		const other = new Error( 'Failed to create preview site', { cause: new Error( 'offline' ) } );
		expect( creationError( other ) ).toBe( other );
	} );
} );
