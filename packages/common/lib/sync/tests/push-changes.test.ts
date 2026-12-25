import { describe, expect, it } from 'vitest';
import { describePushChanges, withPushChanges } from '../push-changes';
import type { PushChanges } from '@studio/providers';

const none: PushChanges = {
	options: [],
	plugins: { activated: [], deactivated: [] },
	content: [],
};

describe( 'describing what a push changed', () => {
	it( 'says each setting, plugin and kind of content that changed', () => {
		expect(
			describePushChanges( {
				options: [
					{ name: 'blogname', before: 'Acme', after: 'Acme & Co' },
					{ name: 'blogdescription', before: null, after: 'Tools' },
					{ name: 'stylesheet', before: 'twentytwentyfour', after: 'acme' },
					{ name: 'default_comment_status', before: 'open', after: 'closed' },
				],
				plugins: {
					activated: [ 'akismet/akismet.php', 'hello.php' ],
					deactivated: [ 'seo/seo.php' ],
				},
				content: [
					{ type: 'post', added: 1, updated: 2, removed: 0 },
					{ type: 'product', added: 0, updated: 0, removed: 3 },
				],
			} )
		).toEqual( [
			'Site title changed from “Acme” to “Acme & Co”.',
			'Tagline changed from empty to “Tools”.',
			'Theme changed from “twentytwentyfour” to “acme”.',
			'Comments are now closed by default on new posts.',
			'Plugins activated: akismet, hello.',
			'Plugins deactivated: seo.',
			'Posts: 1 added, 2 updated.',
			'product: 3 removed.',
		] );
	} );

	it( 'says that nothing changed only when the provider could tell', () => {
		expect( withPushChanges( 'Pushed.', none ) ).toBe(
			'Pushed.\nThe live site’s settings and content were already the same.'
		);
		expect( withPushChanges( 'Pushed.', undefined ) ).toBe( 'Pushed.' );
	} );
} );
