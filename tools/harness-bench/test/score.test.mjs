import assert from 'node:assert/strict';
import { test } from 'vitest';
import { scoreContent, scoreOutcome } from '../lib/score.mjs';
import { BLOCKS, OUTCOME } from './fixtures/outcome.mjs';

test( 'scoreContent counts nested blocks and no classic HTML in pure blocks', () => {
	const score = scoreContent( BLOCKS );
	assert.equal( score.blocks, 3 );
	assert.equal( score.classicChars, 0 );
} );

test( 'scoreContent counts raw HTML and core/html as classic', () => {
	const classic = '<div class="hero"><h1>Bean There</h1></div>';
	const html = '<!-- wp:html --><section>Hours</section><!-- /wp:html -->';
	const score = scoreContent( `${ classic }\n${ BLOCKS }\n${ html }` );
	assert.equal( score.blocks, 4 );
	assert.equal(
		score.classicChars,
		classic.replace( /\s/g, '' ).length + '<section>Hours</section>'.length
	);
} );

test( 'scoreContent: a page of plain HTML is all classic', () => {
	const score = scoreContent( '<h1>Hi</h1><p>There</p>' );
	assert.equal( score.blocks, 0 );
	assert.equal( score.classicChars, score.totalChars );
} );

test( 'scoreOutcome scores only created sites, changed theme files and page-like posts', () => {
	const score = scoreOutcome( OUTCOME );
	assert.equal( score.sitesCreated, 1 );
	// home + menu + templates/index.html (single.html is as released).
	assert.equal( score.items, 3 );
	assert.equal( score.blocks, 6 );
	assert.equal( score.invalidBlocks, 2 );
	assert.equal( score.validPct, 66.7 );
	assert.ok( score.classicPct > 0 && score.classicPct < 100 );
} );

test( 'scoreOutcome: a custom theme (not from WordPress.org) counts all its templates', () => {
	const site = { ...OUTCOME.sites[ 1 ], themeChanges: null };
	assert.equal( scoreOutcome( { sites: [ site ] } ).items, 4 );
} );

test( "scoreOutcome: a classic PHP theme's templates are classic content", async () => {
	const { scoreOutcome, phpMarkup } = await import( '../lib/score.mjs' );
	assert.equal(
		phpMarkup( '<h1><?php echo "x"; ?></h1><?= $y ?><p>Hi</p>' ),
		'<h1></h1><p>Hi</p>'
	);
	const score = scoreOutcome( {
		sites: [
			{
				created: true,
				theme: { stylesheet: 't', isBlockTheme: false },
				content: [ { id: 1, type: 'page', slug: 'home', content: '' } ],
				themeFiles: {
					'front-page.php': '<?php get_header(); ?><main><h1>Nonna</h1></main>',
					'functions.php': '<?php add_action(); ?>',
					'style.css': 'body{}',
				},
			},
		],
	} );
	assert.equal( score.classicTheme, true );
	assert.equal( score.blocks, 0 );
	assert.equal( score.classicPct, 100 );
	assert.deepEqual(
		score.detail.map( ( d ) => d.slug ),
		[ 'home', 'front-page.php' ]
	);
} );
