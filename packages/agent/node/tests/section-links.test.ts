import { linkSectionsToHome } from '@studio/agent/core/section-links';

describe( 'linkSectionsToHome', () => {
	it.each( [
		[
			'a menu item',
			'<!-- wp:navigation-link {"label":"Contact","url":"#contact"} /-->',
			'<!-- wp:navigation-link {"label":"Contact","url":"/#contact"} /-->',
		],
		[
			'a plain link',
			'<p><a class="x" href="#contact">Contact</a></p>',
			'<p><a class="x" href="/#contact">Contact</a></p>',
		],
	] )( 'points %s at the home page', ( _, before, after ) => {
		expect( linkSectionsToHome( before ).content ).toBe( after );
		expect( linkSectionsToHome( before ).notes ).toHaveLength( 1 );
		expect( linkSectionsToHome( after ) ).toEqual( { content: after, notes: [] } );
	} );

	it.each( [
		[ 'an empty link', '<a href="#">Menu</a>' ],
		[ 'the skip link', '<a href="#wp--skip-link--target">Skip to content</a>' ],
		[ "a post's comments", '<a href="#comments">Comments</a>' ],
		[ 'a link within the markup', '<div id="menu"></div><a href="#menu">Menu</a>' ],
		[ 'text that only looks like a link', '<p>Write href="#contact" in the menu</p>' ],
		[ 'a color', '<!-- wp:group {"style":{"color":{"background":"#fafafa"}}} -->' ],
	] )( 'leaves %s as written', ( _, markup ) => {
		expect( linkSectionsToHome( markup ) ).toEqual( { content: markup, notes: [] } );
	} );
} );
