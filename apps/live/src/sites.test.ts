import { describe, expect, it } from 'vitest';
import { creationError, mergeSites, PreviewCreationRefused } from './sites';
import type { PreviewSite } from '@studio/providers';
import type { SyncSite } from '@studio/providers/wpcom/browser';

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
