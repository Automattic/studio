import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { composeImagePrompt } from '@studio/agent/core/image-generation';
import { resolveImageFilePath } from '@studio/agent/core/tools/generate-images';

const SITES_ROOT = path.resolve( '/studio-sites' );

describe( 'composeImagePrompt', () => {
	it( 'adds the lettering clause only when the subject names a text carrier', () => {
		const clean = composeImagePrompt( { subject: 'A misty mountain range at dawn' } );
		expect( clean ).not.toContain( 'unmarked' );

		const carrier = composeImagePrompt( { subject: 'A bakery storefront at dusk' } );
		expect( carrier ).toContain( 'its face is unmarked' );
	} );

	it( 'caps prompt length by shedding trailing context, keeping the subject', () => {
		const longContext = Array( 800 ).fill( 'context' ).join( ' ' );
		const prompt = composeImagePrompt(
			{ subject: 'A red canoe on a still lake' },
			{ siteContext: longContext }
		);
		expect( prompt.startsWith( 'A red canoe on a still lake' ) ).toBe( true );
		expect( prompt.length ).toBeLessThan( longContext.length );
	} );
} );

describe( 'resolveImageFilePath', () => {
	it( 'accepts .webp paths inside the sites root', () => {
		const target = path.join( SITES_ROOT, 'my-site', 'wp-content', 'a.webp' );
		expect( resolveImageFilePath( SITES_ROOT, target ) ).toBe( target );
	} );

	it( 'rejects paths escaping the sites root', () => {
		expect( () =>
			resolveImageFilePath( SITES_ROOT, path.join( SITES_ROOT, '..', 'escape.webp' ) )
		).toThrow( /inside the Studio sites directory/ );
	} );

	it( 'rejects other extensions', () => {
		expect( () => resolveImageFilePath( SITES_ROOT, path.join( SITES_ROOT, 'a.jpg' ) ) ).toThrow(
			/end in .webp/
		);
	} );
} );
