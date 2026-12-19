import { describe, expect, it } from 'vitest';
import { loadSkills } from '@studio/agent/core/skills';

describe( 'bundled skills', () => {
	it( 'keeps custom theme and plugin asset-version rules in the block-content skill', () => {
		const skill = loadSkills().find( ( candidate ) => candidate.name === 'block-content' );

		expect( skill?.body ).toContain(
			'After you edit a CSS or JS file in a custom theme or custom plugin'
		);
		expect( skill?.body ).toContain( 'Bump the `Version:` header' );
		expect( skill?.body ).toContain( 'filemtime()' );
		expect( skill?.body ).toContain( 'wp_enqueue_style' );
		expect( skill?.body ).toContain( 'wp_enqueue_script' );
		expect( skill?.body ).toContain( 'Jetpack or WooCommerce' );
		expect( skill?.body ).toContain( 'do not ask the user or wait until publish' );
	} );

	it( 'does not duplicate the asset-version procedure outside block-content', () => {
		for ( const skill of loadSkills() ) {
			if ( skill.name === 'block-content' ) {
				continue;
			}
			expect( skill.body, skill.name ).not.toContain( 'filemtime()' );
		}
	} );

	it( 'points site-work runbooks at the block-content asset-version rules', () => {
		for ( const name of [ 'edit-manage-site', 'edit-manage-ssh-site', 'visual-design' ] ) {
			const skill = loadSkills().find( ( candidate ) => candidate.name === name );
			expect( skill?.body, name ).toContain( "block-content` skill's asset-version rules" );
		}
	} );
} );
