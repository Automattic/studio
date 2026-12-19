import { describe, expect, it } from 'vitest';
import { describePreviewExpiry, getWpcomFrameUrl, getWpcomPageUrl } from './live-preview';

describe( 'describePreviewExpiry', () => {
	const now = Date.UTC( 2026, 0, 1 );
	const day = 24 * 60 * 60 * 1000;

	it( 'counts the days WordPress.com still keeps the site', () => {
		expect(
			describePreviewExpiry( { expired: false, expiresAt: now + 29.5 * day }, { now } )
		).toBe( 'Expires in 29 days' );
		expect( describePreviewExpiry( { expired: false, expiresAt: now + day }, { now } ) ).toBe(
			'Expires in 1 day'
		);
		expect( describePreviewExpiry( { expired: false, expiresAt: now + 3600 }, { now } ) ).toBe(
			'Expires today'
		);
	} );

	it( 'shows the local calendar date for sidebar previews with a known expiry', () => {
		const options = { format: 'date', locale: 'en', now } as const;
		const expiresAt = new Date( 2026, 11, 17, 0, 30 ).getTime();
		expect( describePreviewExpiry( { expired: false, expiresAt }, options ) ).toBe(
			'Expires Dec 17'
		);
		expect( describePreviewExpiry( { expired: false }, options ) ).toBeUndefined();
		expect( describePreviewExpiry( { expired: false, expiresAt: now }, options ) ).toBe(
			'Expired'
		);
	} );

	it( 'says when the site expired', () => {
		expect( describePreviewExpiry( { expired: true, expiresAt: now - day }, { now } ) ).toBe(
			'Expired'
		);
	} );
} );

describe( 'getWpcomFrameUrl', () => {
	it( 'opens a page of a site that isn’t launched with its share code', () => {
		const share = 'https://example.wpcomstaging.com/?share=abc';
		expect( getWpcomFrameUrl( 'https://example.wpcomstaging.com/about/?page=2', share ) ).toBe(
			'https://example.wpcomstaging.com/about/?page=2&iframe=true&preview=true&share=abc&hide_claim=1'
		);
	} );

	it( 'requests a clean frame on launched sites and keeps the page fragment', () => {
		expect( getWpcomFrameUrl( 'https://example.com/about/#team' ) ).toBe(
			'https://example.com/about/?iframe=true&preview=true#team'
		);
	} );
} );

describe( 'getWpcomPageUrl', () => {
	it( 'keeps the destination after a redirect without recording the embedded share code', () => {
		const share = 'https://example.com/?share=abc';
		const frame = getWpcomFrameUrl( 'https://example.com/about/?page=2#team', share );
		expect( getWpcomPageUrl( frame.replace( '/about/', '/people/' ), share ) ).toBe(
			'https://example.com/people/?page=2#team'
		);
	} );

	it( 'preserves unrelated preview and sharing parameters', () => {
		const url = 'https://example.com/?preview=true&share=other';
		expect( getWpcomPageUrl( url, 'https://example.com/?share=abc' ) ).toBe( url );
	} );
} );
