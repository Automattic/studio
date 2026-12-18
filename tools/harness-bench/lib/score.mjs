// Scores the pages a run built, from the outcome that Studio's eval runner
// captures (apps/cli/ai/eval-outcome.ts) for each site the run created:
// published content (`content[]`), the theme's template and part files
// (`themeFiles`), and the blocks the site's own editor found invalid
// (`invalidBlocks`).
//
// - validPct: blocks the editor accepts / all blocks.
// - classicPct: share of the content, in non-space characters, that is not in
//   real blocks: raw HTML outside block comments (classic content), and
//   `core/html` blocks.
import { parse } from '@wordpress/block-serialization-default-parser';

const SCORED_TYPES = new Set( [ 'page', 'post', 'wp_template', 'wp_template_part', 'wp_block' ] );
const THEME_FILE = /^(templates|parts)\/.+\.html$/;
// A classic (PHP) theme's templates: the page markup lives here, not in blocks.
const CLASSIC_TEMPLATE = /^[^/]+\.php$/;
const NOT_TEMPLATE = new Set( [ 'functions.php' ] );

// The HTML of a PHP template, without its PHP code.
export function phpMarkup( text ) {
	return ( text ?? '' ).replace( /<\?(?:php|=)?[\s\S]*?(?:\?>|$)/g, '' );
}

const visible = ( text ) => ( text ?? '' ).replace( /\s+/g, '' ).length;

export function scoreContent( content ) {
	let blocks = 0;
	let classicChars = 0;
	const walk = ( list, topLevel ) => {
		for ( const block of list ) {
			if ( ! block.blockName ) {
				// Text between blocks. Only top-level text is classic content: inside
				// a block it is that block's own markup.
				if ( topLevel ) classicChars += visible( block.innerHTML );
				continue;
			}
			blocks += 1;
			if ( block.blockName === 'core/html' || block.blockName === 'core/freeform' ) {
				classicChars += visible( block.innerHTML );
			}
			walk( block.innerBlocks ?? [], false );
		}
	};
	walk( parse( content ?? '' ), true );
	return { blocks, classicChars, totalChars: visible( content ) };
}

function released( site, file ) {
	return Array.isArray( site.themeChanges ) && ! site.themeChanges.includes( file );
}

// The pages, templates and parts of one site, with their invalid block count.
function siteItems( site ) {
	const invalidBy = new Map();
	for ( const entry of site.invalidBlocks ?? [] ) {
		const key = entry.type === 'theme-file' ? `file:${ entry.slug }` : `post:${ entry.id }`;
		invalidBy.set( key, ( invalidBy.get( key ) ?? 0 ) + ( entry.blocks?.length ?? 0 ) );
	}
	const items = [];
	for ( const post of site.content ?? [] ) {
		if ( ! SCORED_TYPES.has( post.type ) ) continue;
		items.push( {
			kind: post.type,
			slug: post.slug,
			isFront: Boolean( post.isFront ),
			invalid: invalidBy.get( `post:${ post.id }` ) ?? 0,
			...scoreContent( post.content ),
		} );
	}
	// A classic theme's top-level PHP templates count as classic content: all
	// of their markup is outside blocks.
	if ( site.theme && site.theme.isBlockTheme === false ) {
		for ( const [ file, text ] of Object.entries( site.themeFiles ?? {} ) ) {
			if ( ! CLASSIC_TEMPLATE.test( file ) || NOT_TEMPLATE.has( file ) || released( site, file ) )
				continue;
			const score = scoreContent( phpMarkup( text ) );
			items.push( {
				kind: 'classic-template',
				slug: file,
				isFront: false,
				invalid: 0,
				...score,
			} );
		}
	}
	// A theme file as its WordPress.org release ships it is not the run's work.
	for ( const [ file, text ] of Object.entries( site.themeFiles ?? {} ) ) {
		if ( ! THEME_FILE.test( file ) || released( site, file ) ) continue;
		items.push( {
			kind: 'theme-file',
			slug: file,
			isFront: false,
			invalid: invalidBy.get( `file:${ file }` ) ?? 0,
			...scoreContent( text ),
		} );
	}
	return items;
}

const pct = ( part, whole ) => ( whole > 0 ? Math.round( ( part / whole ) * 1000 ) / 10 : null );

export function scoreOutcome( outcome ) {
	const sites = ( outcome?.sites ?? [] ).filter( ( site ) => site.created );
	const items = sites.flatMap( siteItems );
	const blocks = items.reduce( ( sum, item ) => sum + item.blocks, 0 );
	const invalid = items.reduce( ( sum, item ) => sum + Math.min( item.invalid, item.blocks ), 0 );
	const classicChars = items.reduce( ( sum, item ) => sum + item.classicChars, 0 );
	const totalChars = items.reduce( ( sum, item ) => sum + item.totalChars, 0 );
	return {
		sitesCreated: sites.length,
		siteErrors: sites.filter( ( site ) => site.error ).map( ( site ) => site.error ),
		items: items.length,
		pages: items.filter( ( item ) => item.kind === 'page' ).length,
		classicTheme: sites.some( ( site ) => site.theme?.isBlockTheme === false ),
		blocks,
		invalidBlocks: invalid,
		validPct: pct( blocks - invalid, blocks ),
		classicPct: pct( classicChars, totalChars ),
		detail: items,
	};
}
