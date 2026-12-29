import { describe, expect, it } from 'vitest';
import {
	getFileBeingWritten,
	getToolDetail,
	getToolDisplayName,
} from '@studio/agent/protocol/tools';

describe( 'tool display helpers', () => {
	it( 'summarizes common WP-CLI commands from their input', () => {
		expect(
			getToolDisplayName( 'wp_cli', {
				command: 'post list --post_type=post --post_status=publish',
			} )
		).toBe( 'List published posts' );
		expect(
			getToolDisplayName( 'wp_cli', {
				command: 'plugin activate jetpack',
			} )
		).toBe( 'Activate plugin: Jetpack' );
		expect(
			getToolDisplayName( 'wp_cli', {
				command: 'option get blogname',
			} )
		).toBe( 'Read site title' );
	} );

	it( 'formats WP-CLI plugin and theme targets as display names', () => {
		expect(
			getToolDisplayName( 'wp_cli', {
				command: 'plugin install woocommerce',
			} )
		).toBe( 'Install plugin: WooCommerce' );
		expect(
			getToolDisplayName( 'wp_cli', {
				command: 'plugin activate classic-editor',
			} )
		).toBe( 'Activate plugin: Classic Editor' );
		expect(
			getToolDisplayName( 'wp_cli', {
				command: 'plugin install --activate woocommerce',
			} )
		).toBe( 'Install plugin: WooCommerce' );
		expect(
			getToolDisplayName( 'wp_cli', {
				command: 'plugin install --version 9.0 woocommerce',
			} )
		).toBe( 'Install plugin: WooCommerce' );
		expect(
			getToolDisplayName( 'wp_cli', {
				command: 'theme activate my-custom-theme',
			} )
		).toBe( 'Activate theme: My Custom Theme' );
	} );

	it( 'does not treat WP-CLI flags as plugin names', () => {
		expect(
			getToolDisplayName( 'wp_cli', {
				command: 'plugin update --all',
			} )
		).toBe( 'Update all plugins' );
		expect(
			getToolDisplayName( 'wp_cli', {
				command: 'plugin activate --all',
			} )
		).toBe( 'Activate all plugins' );
		expect(
			getToolDisplayName( 'wp_cli', {
				command: 'plugin deactivate --all',
			} )
		).toBe( 'Deactivate all plugins' );
	} );

	it( 'ignores large WP-CLI payload values when deriving labels', () => {
		expect(
			getToolDisplayName( 'wp_cli', {
				command: `post create --post_type=page --post_content=${ 'Block content '.repeat(
					1000
				) } --post_type=post`,
			} )
		).toBe( 'Create page' );
	} );

	it( 'keeps the full WP-CLI command available as detail', () => {
		expect( getToolDetail( 'wp_cli', { command: 'plugin activate jetpack' } ) ).toBe(
			'wp plugin activate jetpack'
		);
	} );

	it( 'keeps terminal command detail available for compact surfaces', () => {
		expect( getToolDisplayName( 'Bash' ) ).toBe( 'Run' );
		expect( getToolDetail( 'Bash', { command: 'npm test' } ) ).toBe( 'npm test' );
	} );

	it( 'truncates long terminal commands', () => {
		const detail = getToolDetail( 'Bash', {
			command: "cat > /tmp/now-playing-draft.txt << 'ENDOFPOST' with much more text after it",
		} );

		expect( detail.length ).toBeLessThanOrEqual( 60 );
		expect( detail.endsWith( '…' ) ).toBe( true );
	} );

	it( 'shows a screenshot target from a url or a local site', () => {
		expect( getToolDetail( 'take_screenshot', { url: 'http://localhost:8888/pricing' } ) ).toBe(
			'http://localhost:8888/pricing'
		);
		expect( getToolDetail( 'take_screenshot', { nameOrPath: 'My Site' } ) ).toBe( 'My Site' );
		expect( getToolDetail( 'take_screenshot', { nameOrPath: 'My Site', path: '/about' } ) ).toBe(
			'My Site /about'
		);
		expect( getToolDetail( 'take_screenshot', {} ) ).toBe( '' );
		expect(
			getToolDetail( 'take_screenshot', {
				url: 'http://localhost:8888/exact',
				nameOrPath: 'My Site',
				path: '/about',
			} )
		).toBe( 'http://localhost:8888/exact' );
	} );

	it( 'does not reveal which design options the agent chose', () => {
		expect(
			getToolDetail( 'pick_design', {
				options: 4,
				chosen: [ { layout: 'Stacked bands', direction: 'Art Deco', reason: 'Bold and festive.' } ],
			} )
		).toBe( '' );
	} );

	it( 'summarizes Ask User questions without exposing the raw tool name', () => {
		expect(
			getToolDetail( 'AskUserQuestion', {
				questions: [
					{
						question: 'What kind of visual direction should this site use?',
						options: [],
					},
				],
			} )
		).toBe( 'What kind of visual direction should this site use?' );
	} );
} );

it.each( [
	[ 'Write', {}, undefined ],
	[ 'Write', { path: '/site/theme/style.css' }, 'Writing theme/style.css' ],
	[
		'Write',
		{ path: '/site/theme/style.css', content: 'a\nb\n' },
		'Writing 2 lines to theme/style.css',
	],
	[
		'Edit',
		{
			path: '/site/theme/style.css',
			edits: [ { oldText: 'a', newText: 'a\nb' }, { oldText: 'c' } ],
		},
		'Editing 2 lines in theme/style.css',
	],
	[ 'Read', { path: '/site/theme/style.css' }, undefined ],
] )( 'names the file a partial %s call %j is writing', ( name, args, expected ) => {
	const content = [
		{ type: 'text', text: 'Now the styles.' },
		{ type: 'toolCall', name, arguments: args },
	];
	expect( getFileBeingWritten( { role: 'assistant', content } ) ).toBe( expected );
} );
