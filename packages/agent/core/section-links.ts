const TEMPLATE_PART = /[\\/]wp-content[\\/]themes[\\/][^\\/]+[\\/]parts[\\/].+\.html$/;
const BLOCK = /<!--\s+wp:[\s\S]*?-->/g;
// Targets a page has of its own: its top, its content, and a post's comments.
const ON_EVERY_PAGE = /^(?:wp--.*|top|content|main|main-content|primary|comments|respond)$/;
const TAG = /<[a-z][^<>]*>/gi;

export function isTemplatePartFile( file: string ): boolean {
	return TEMPLATE_PART.test( file );
}

export function isSharedPostType( type: string | undefined ): boolean {
	return type === 'wp_navigation' || type === 'wp_template_part';
}

/**
 * Points section links in markup that shows on every page, such as the header, at the home page's
 * sections. `#contact` there works only on a page that has that section. A link to something in the
 * same markup or on every page, or to nothing (`#`), stays as written.
 */
export function linkSectionsToHome( content: string ): { content: string; notes: string[] } {
	const own = new Set(
		[ ...content.matchAll( /\bid="([^"]+)"|"anchor":"([^"]+)"/g ) ].map(
			( [ , id, anchor ] ) => id ?? anchor
		)
	);
	const linked = new Set< string >();
	const toHome = ( match: string, before: string, section: string ) => {
		if ( own.has( section ) || ON_EVERY_PAGE.test( section ) ) {
			return match;
		}
		linked.add( section );
		return `${ before }/#${ section }`;
	};
	const fixed = content
		.replace( BLOCK, ( block ) => block.replace( /("url":")#([^"\\]+)/g, toHome ) )
		.replace( TAG, ( tag ) => tag.replace( /(\shref=")#([^"]+)/g, toHome ) );
	const names = [ ...linked ].map( ( section ) => `/#${ section }` ).join( ', ' );
	return {
		content: fixed,
		notes: linked.size
			? [ `Section links now lead to the home page's sections from every page: ${ names }.` ]
			: [],
	};
}
