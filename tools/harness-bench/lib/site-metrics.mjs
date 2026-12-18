// Pure counts for the site-quality numbers: block types, inline styles,
// hard-coded colors against theme presets, and medians.
import { parse } from '@wordpress/block-serialization-default-parser';
import { phpMarkup } from './score.mjs';

const SCORED_TYPES = new Set( [ 'page', 'post', 'wp_template', 'wp_template_part', 'wp_block' ] );
const THEME_FILE = /^(templates|parts|patterns)\/.+\.(html|php)$/;

export function median( values ) {
	const list = values
		.filter( ( v ) => typeof v === 'number' && ! Number.isNaN( v ) )
		.sort( ( a, b ) => a - b );
	if ( ! list.length ) return null;
	const mid = Math.floor( list.length / 2 );
	return list.length % 2 ? list[ mid ] : ( list[ mid - 1 ] + list[ mid ] ) / 2;
}

// A color written as a value: #rgb, #rgba, #rrggbb, #rrggbbaa (not in an
// href such as "#menu"), rgb()/rgba()/hsl()/hsla().
const HEX = /(?<!href=["'])(?<![\w&/])#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])/gi;
const FUNC = /\b(?:rgba?|hsla?)\(\s*[\d.]/gi;
// A preset in block attributes, a preset class, or a preset CSS variable.
const PRESET =
	/var:preset\|color\||\bhas-[a-z0-9-]+?-(?:background-)?color\b(?<!has-(?:text|background|link)-color)|var\(--wp--preset--color--/gi;
const INLINE_STYLE = /\sstyle\s*=\s*["']/gi;

const count = ( text, re ) => ( text.match( re ) ?? [] ).length;

export function styleCounts( text ) {
	const source = text ?? '';
	return {
		inlineStyles: count( source, INLINE_STYLE ),
		hardColors: count( source, HEX ) + count( source, FUNC ),
		presetColors: count( source, PRESET ),
	};
}

function blockNames( content ) {
	const names = new Set();
	const walk = ( list ) => {
		for ( const block of list ) {
			if ( block.blockName ) names.add( block.blockName );
			walk( block.innerBlocks ?? [] );
		}
	};
	walk( parse( content ?? '' ) );
	return names;
}

function released( site, file ) {
	return Array.isArray( site.themeChanges ) && ! site.themeChanges.includes( file );
}

// The texts of one created site that the run wrote: published content and
// changed theme templates, parts and patterns.
function siteTexts( site ) {
	const texts = [];
	for ( const post of site.content ?? [] ) {
		if ( SCORED_TYPES.has( post.type ) ) texts.push( post.content ?? '' );
	}
	for ( const [ file, text ] of Object.entries( site.themeFiles ?? {} ) ) {
		if ( THEME_FILE.test( file ) && ! released( site, file ) ) texts.push( text ?? '' );
	}
	// A classic theme's page markup is in its top-level PHP templates.
	if ( site.theme?.isBlockTheme === false ) {
		for ( const [ file, text ] of Object.entries( site.themeFiles ?? {} ) ) {
			if ( /^[^/]+\.php$/.test( file ) && file !== 'functions.php' && ! released( site, file ) ) {
				texts.push( phpMarkup( text ) );
			}
		}
	}
	return texts;
}

// Block usage over every created site in the eval outcome.
export function blockUsage( outcome ) {
	const sites = ( outcome?.sites ?? [] ).filter( ( site ) => site.created );
	const names = new Set();
	const totals = { inlineStyles: 0, hardColors: 0, presetColors: 0 };
	for ( const site of sites ) {
		for ( const text of siteTexts( site ) ) {
			for ( const name of blockNames( text ) ) names.add( name );
			const c = styleCounts( text );
			for ( const key of Object.keys( totals ) ) totals[ key ] += c[ key ];
		}
	}
	const colors = totals.hardColors + totals.presetColors;
	return {
		blockTypes: names.size,
		coreBlockTypes: [ ...names ].filter( ( n ) => n.startsWith( 'core/' ) ).length,
		...totals,
		presetColorPct: colors ? Math.round( ( totals.presetColors / colors ) * 1000 ) / 10 : null,
		blockTypeList: [ ...names ].sort(),
	};
}

// Median of each numeric key over a list of objects.
export function medianOf( list, keys ) {
	return Object.fromEntries(
		keys.map( ( key ) => [ key, median( list.map( ( item ) => item?.[ key ] ) ) ] )
	);
}
