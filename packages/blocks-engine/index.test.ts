import { describe, expect, it } from 'vitest';
import { blocksFromHtml, blockSelectors, type BlockSpec } from './index';

const names = ( blocks: BlockSpec[] ): unknown[] =>
	blocks.map( ( block ) =>
		block.innerBlocks.length ? [ block.name, names( block.innerBlocks ) ] : block.name
	);

describe( 'blocksFromHtml', () => {
	it( 'keeps every element as a core block with its classes', () => {
		const icons: string[] = [];
		const blocks = blocksFromHtml(
			`<section class="s-hero ground"><div class="container"><h1 class="display">Breathe</h1><p class="lead">Classes all week.</p>
			<a class="btn" href="/classes">Book</a> <span>or call</span>
			<ul class="list"><li>Vinyasa</li><li>Yin</li></ul>
			<figure class="photo"><img src="assets/hero-photo.jpg" alt="A studio"><figcaption>Our room</figcaption></figure>
			<a class="card" href="/intro"><h3>Intro pass</h3><p>Two weeks.</p></a>
			<svg class="mark" viewBox="0 0 10 10"><path fill="currentColor" d="M0 0h10v10z"/></svg><hr></div></section>`,
			{
				css: '.mark { color: #b5532f }',
				ink: '#111111',
				saveIcon: ( svg ) => `icon-${ icons.push( svg ) }.svg`,
			}
		);
		expect( names( blocks ) ).toEqual( [
			[
				'core/group',
				[
					[
						'core/group',
						[
							'core/heading',
							'core/paragraph',
							'core/paragraph',
							[ 'core/list', [ 'core/list-item', 'core/list-item' ] ],
							'core/image',
							[ 'core/group', [ 'core/heading', 'core/paragraph' ] ],
							'core/paragraph',
							'core/separator',
						],
					],
				],
			],
		] );
		expect( blocks[ 0 ].attributes ).toMatchObject( {
			tagName: 'section',
			className: 's-hero ground',
		} );
		const run = blocks[ 0 ].innerBlocks[ 0 ].innerBlocks[ 2 ];
		expect( run.attributes ).toMatchObject( { className: 'html-run' } );
		expect( run.attributes.content ).toContain( '<a class="btn" href="/classes">Book</a>' );
		expect( blocks[ 0 ].innerBlocks[ 0 ].innerBlocks[ 4 ].attributes ).toMatchObject( {
			url: 'assets/hero-photo.jpg',
			caption: 'Our room',
		} );
		expect( icons[ 0 ] ).toContain( '#b5532f' );
	} );

	it( 'lists the posts of the site live, from the markup of the first', () => {
		const [ query ] = blocksFromHtml(
			`<div data-posts="post:10" class="s-writing__posts"><ul class="s-writing__list">
			<li><article class="s-writing__row"><h2 data-post="title" class="h4"><a href="#">One</a></h2><div data-post="date"><time>May 1</time></div></article></li>
			<li><article class="s-writing__row"><h2 data-post="title" class="h4"><a href="#">Two</a></h2><div data-post="date"><time>May 2</time></div></article></li>
			</ul></div>`,
			{ css: '', ink: '#111111', saveIcon: () => '' }
		);
		expect( names( [ query ] ) ).toEqual( [
			[
				'core/query',
				[ [ 'core/post-template', [ [ 'core/group', [ 'core/post-title', 'core/post-date' ] ] ] ] ],
			],
		] );
		expect( query.attributes ).toMatchObject( {
			className: 's-writing__posts',
			query: { postType: 'post', perPage: 10, inherit: false },
		} );
		const row = query.innerBlocks[ 0 ].innerBlocks[ 0 ];
		expect( row.innerBlocks[ 0 ].attributes ).toEqual( {
			className: 'h4',
			isLink: true,
			level: 2,
		} );
	} );

	it( 'marks the images of the media library', () => {
		const [ figure, words ] = blocksFromHtml(
			'<figure><img src="/a.jpg" alt=""></figure><p>One <img src="/a.jpg" class="loaf"></p>',
			{ css: '', ink: '#111111', saveIcon: () => '', media: new Map( [ [ '/a.jpg', 7 ] ] ) }
		);
		expect( figure.attributes ).toMatchObject( { id: 7, url: '/a.jpg' } );
		expect( words.attributes.content ).toContain( 'class="loaf wp-image-7"' );
	} );

	it( 'keeps styling the icons that became images', () =>
		expect( blockSelectors( '.menu svg{width:20px;mask:url(a.svg)}' ) ).toBe(
			'.menu :is(svg, :where(.is-icon)){width:20px;mask:url(a.svg)}'
		) );

	it( 'paints repeated icons in rule order with the colour of each surrounding element', () => {
		const icon = '<svg class="mark"><path class="line" stroke="currentColor"/></svg>';
		const saved: string[] = [];
		blocksFromHtml( `<aside class="warm">${ icon }</aside><p class="cool">${ icon }</p>${ icon }`, {
			css: `:root { --accent: red; --stroke: currentColor; }
				@media screen { .mark { color: pink; fill: pink } }
				.mark { color: inherit }
				.mark { color: purple }
				.panel .warm, .other { color: white; color: var(--accent) }
				.warm { color: yellow }
				.cool { color: var(--missing, blue) }
				.mark path { stroke: var(--stroke); fill: none }
				.line { stroke-width: 2 }`,
			ink: '#111111',
			saveIcon: ( svg ) => `icon-${ saved.push( svg ) }.svg`,
		} );
		expect( saved ).toHaveLength( 3 );
		for ( const [ index, colour ] of [ 'red', 'blue', '#111111' ].entries() ) {
			expect( saved[ index ] ).toContain(
				`stroke="${ colour }" style="stroke: ${ colour }; fill: none; stroke-width: 2"`
			);
		}
	} );

	it( 'uses only the current stylesheet for a class shared by different pages', () => {
		const icons: string[] = [];
		for ( const css of [ '.mark { color: green }', '.mark { color: blue }' ] ) {
			blocksFromHtml( '<svg class="mark"><path fill="currentColor"/></svg>', {
				css,
				ink: 'black',
				saveIcon: ( svg ) => String( icons.push( svg ) ),
			} );
		}
		expect( icons[ 0 ] ).toContain( 'fill="green"' );
		expect( icons[ 1 ] ).toContain( 'fill="blue"' );
	} );

	it( 'keeps a class selector matching once a block puts its own class first', () =>
		expect( blockSelectors( '[class^="s-"] ul{margin:0}' ) ).toBe(
			':is([class^="s-"], [class*=" s-"]) ul{margin:0}'
		) );

	it( 'publishes nothing that runs', () => {
		const icons: string[] = [];
		const blocks = blocksFromHtml(
			`<div><script>steal()</script ><p>Words <script>steal()</script><a href="/a" onclick="steal()">a</a>
			<a href=" java&#10;script:steal()">b</a></p><svg onload="steal()"><script>steal()</script><path d="M0 0"/></svg></div>`,
			{ css: '', ink: '#111111', saveIcon: ( svg ) => String( icons.push( svg ) ) }
		);
		expect( icons ).toHaveLength( 1 );
		expect( JSON.stringify( [ blocks, icons ] ) ).not.toContain( 'steal' );
	} );

	it( 'keeps an icon in the text’s color, and one a stylesheet draws from empty elements', () => {
		const [ menu ] = blocksFromHtml(
			`<p class="menu"><svg viewBox="0 0 9 9"><path d="M0 1h9" fill="none" stroke="currentColor"/></svg><svg viewBox="0 0 9 9"><path fill="#ff8800" d="M0 1h9"/></svg><span class="bar"></span>Menu</p>`,
			{ css: '', ink: '#111111', saveIcon: () => 'icon.svg' }
		);
		const content = String( menu.attributes.content );
		expect( content.match( /mask:url\(icon\.svg\)/gu ) ).toHaveLength( 1 );
		expect( content ).toContain( '<span class="bar html-mark">\u2060</span>' );
	} );

	it( 'keeps a menu button drawn from plain empty elements, and its label', () => {
		const [ menu ] = blocksFromHtml(
			`<details class="menu"><summary aria-label="Menu"><span></span><span></span></summary><p>Bread</p></details>`,
			{ css: '', ink: '#111111', saveIcon: () => 'icon.svg' }
		);
		expect( menu.attributes.summary ).toBe(
			'<span class="html-mark">\u2060</span>'.repeat( 2 ) + '<b class="screen-reader-text">Menu</b>'
		);
	} );
} );
