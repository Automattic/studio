import { linkMenuItems } from '@studio/agent/core/menu-links';
import type { SiteAccess } from '@studio/agent/core/site-access';

const about = { id: 12, type: 'page', url: 'http://localhost/about/' };
const bindings = { url: { source: 'core/post-data', args: { field: 'link' } } };
const link = ( attributes: object ) =>
	`<!-- wp:navigation-link ${ JSON.stringify( attributes ) } /-->`;

function siteFinding( ...posts: unknown[] ) {
	const wpCli = vi.fn().mockResolvedValue( {
		exitCode: 0,
		stdout: `Notice: a plugin's\nLINKED=${ JSON.stringify( posts ) }`,
		stderr: '',
	} );
	return { site: { wpCli } as unknown as SiteAccess, wpCli };
}

describe( 'linkMenuItems', () => {
	it( 'links items that name a page and leaves the rest of the menu as written', async () => {
		const elsewhere = link( { label: 'Shop', url: 'https://example.com/' } );
		const anchor = link( { label: 'Contact', url: '/#contact' } );
		const typed = link( { label: 'About -- us', url: '/about/' } );
		const { site } = siteFinding( null, about );

		const { content, notes } = await linkMenuItems(
			site,
			[ elsewhere, anchor, typed ].join( '\n' )
		);

		const lines = content.split( '\n' );
		expect( lines.slice( 0, 2 ) ).toEqual( [ elsewhere, anchor ] );
		expect( lines[ 2 ] ).toContain( 'About \\u002d\\u002d us' );
		expect( JSON.parse( lines[ 2 ].slice( lines[ 2 ].indexOf( '{' ), -4 ) ) ).toEqual( {
			label: 'About -- us',
			...about,
			kind: 'post-type',
			metadata: { bindings },
		} );
		expect( notes ).toHaveLength( 1 );
	} );

	it( 'asks WordPress nothing when every item is linked already', async () => {
		const { site, wpCli } = siteFinding();
		const menu = link( { label: 'About', ...about, kind: 'post-type', metadata: { bindings } } );

		expect( await linkMenuItems( site, menu ) ).toEqual( { content: menu, notes: [] } );
		expect( wpCli ).not.toHaveBeenCalled();
	} );
} );
