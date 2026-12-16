import { describe, expect, it } from 'vitest';
import { describePreviewExpiry } from './live-preview';

describe( 'describePreviewExpiry', () => {
	const now = Date.UTC( 2026, 0, 1 );
	const day = 24 * 60 * 60 * 1000;

	it( 'counts the days WordPress.com still keeps the site', () => {
		expect( describePreviewExpiry( { expired: false, expiresAt: now + 29.5 * day }, now ) ).toBe(
			'Expires in 29 days'
		);
		expect( describePreviewExpiry( { expired: false, expiresAt: now + day }, now ) ).toBe(
			'Expires in 1 day'
		);
		expect( describePreviewExpiry( { expired: false, expiresAt: now + 3600 }, now ) ).toBe(
			'Expires today'
		);
	} );

	it( 'says when the site expired', () => {
		expect( describePreviewExpiry( { expired: true, expiresAt: now - day }, now ) ).toBe(
			'Expired'
		);
	} );
} );
