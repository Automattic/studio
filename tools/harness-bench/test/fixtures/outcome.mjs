// A run's outcome: what the eval runner found on the sites it made.

export const BLOCKS = `<!-- wp:group -->
<div class="wp-block-group"><!-- wp:heading -->
<h2 class="wp-block-heading">Menu</h2>
<!-- /wp:heading -->
<!-- wp:paragraph -->
<p>Coffee</p>
<!-- /wp:paragraph --></div>
<!-- /wp:group -->`;

export const OUTCOME = {
	sites: [
		{
			created: false,
			content: [ { id: 9, type: 'page', slug: 'bystander', content: '<p>x</p>' } ],
		},
		{
			created: true,
			content: [
				{ id: 1, type: 'page', slug: 'home', isFront: true, content: BLOCKS },
				{ id: 2, type: 'page', slug: 'menu', content: '<h1>Menu</h1>' },
				{ id: 3, type: 'wp_navigation', slug: 'nav', content: '<!-- wp:navigation-link /-->' },
			],
			invalidBlocks: [
				{ id: 1, type: 'page', slug: 'home', blocks: [ 'core/paragraph' ] },
				{ id: 0, type: 'theme-file', slug: 'templates/index.html', blocks: [ 'core/group' ] },
			],
			themeChanges: [ 'templates/index.html' ],
			themeFiles: {
				'templates/index.html': BLOCKS,
				'templates/single.html': BLOCKS,
				'style.css': 'body{}',
			},
		},
	],
};
