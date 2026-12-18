import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'vitest';
import { blockUsage, median, medianOf, styleCounts } from '../lib/site-metrics.mjs';
import { customCode } from '../lib/measure.mjs';

test( 'styleCounts: inline styles, hard-coded colors and preset uses', () => {
	const html =
		'<!-- wp:group {"style":{"color":{"background":"#f7f3e8"}},"textColor":"primary"} -->' +
		'<div class="wp-block-group has-primary-color has-text-color" style="background-color:#f7f3e8;color:rgb(1,2,3)">' +
		'<a href="#add">x</a><p style="color:var(--wp--preset--color--accent)">y</p></div><!-- /wp:group -->' +
		'<!-- wp:button {"backgroundColor":"x","style":{"color":{"text":"var:preset|color|base"}}} /-->';
	assert.deepEqual( styleCounts( html ), { inlineStyles: 2, hardColors: 3, presetColors: 3 } );
} );

test( 'styleCounts: an anchor that looks like hex is not a color', () => {
	assert.equal( styleCounts( '<a href="#cafe">menu</a> <a href="#fff">x</a>' ).hardColors, 0 );
} );

test( 'blockUsage: block types over created sites, changed theme files only', () => {
	const usage = blockUsage( {
		sites: [
			{
				created: true,
				content: [
					{
						type: 'page',
						content:
							'<!-- wp:group --><div><!-- wp:paragraph --><p style="color:#fff">a</p><!-- /wp:paragraph --></div><!-- /wp:group -->',
					},
					{ type: 'attachment', content: '<!-- wp:image /-->' },
				],
				themeChanges: [ 'parts/header.html' ],
				themeFiles: {
					'parts/header.html': '<!-- wp:site-title /-->',
					'templates/index.html': '<!-- wp:query /-->',
				},
			},
			{ created: false, content: [ { type: 'page', content: '<!-- wp:cover /-->' } ] },
		],
	} );
	assert.deepEqual( usage.blockTypeList, [ 'core/group', 'core/paragraph', 'core/site-title' ] );
	assert.equal( usage.blockTypes, 3 );
	assert.equal( usage.inlineStyles, 1 );
	assert.equal( usage.hardColors, 1 );
	assert.equal( usage.presetColorPct, 0 );
} );

test( 'median and medianOf', () => {
	assert.equal( median( [ 3, 1, 2 ] ), 2 );
	assert.equal( median( [ 4, 1, 3, 2 ] ), 2.5 );
	assert.equal( median( [ null, undefined ] ), null );
	assert.deepEqual( medianOf( [ { a: 1, b: 5 }, { a: 3 }, { a: 2, b: 7 } ], [ 'a', 'b' ] ), {
		a: 2,
		b: 6,
	} );
} );

test( 'customCode: a custom theme counts all its CSS/JS, a changed release theme only its changes', () => {
	const site = mkdtempSync( path.join( os.tmpdir(), 'bench-custom-' ) );
	const theme = path.join( site, 'wp-content/themes/t' );
	mkdirSync( path.join( theme, 'assets' ), { recursive: true } );
	writeFileSync( path.join( theme, 'style.css' ), 'a'.repeat( 100 ) );
	writeFileSync( path.join( theme, 'assets/app.js' ), 'b'.repeat( 40 ) );
	const custom = customCode(
		{
			theme: { stylesheet: 't' },
			themeChanges: null,
			customCss: 'cc',
			userGlobalStyles: { styles: { css: 'ggg' } },
		},
		site
	);
	assert.equal( custom.themeCssBytes, 100 );
	assert.equal( custom.customCssBytes, 105 );
	assert.equal( custom.customJsBytes, 40 );
	const release = customCode(
		{ theme: { stylesheet: 't' }, themeChanges: [ 'assets/app.js' ] },
		site
	);
	assert.equal( release.customCssBytes, 0 );
	assert.equal( release.customJsBytes, 40 );
} );
