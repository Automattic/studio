// Counts the images a run put on its sites and says how it made them, so the
// report can show which runs spent work on imagery.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const IMAGE = /\.(jpe?g|png|webp|avif|gif)$/i;
// WordPress's own copies (name-300x200.jpg, name-scaled.jpg) are not new images.
const DERIVED = /-(\d+x\d+|scaled|rotated)\.\w+$/;
const SKIP = /[\\/](plugins|wp-admin|wp-includes|node_modules)[\\/]|[\\/]themes[\\/]twenty/;

// The image files of each site in the run's sites folder: its wp-content,
// where a site's own images live. Work folders an agent left beside the sites
// (sources, screenshots) are not the site.
function siteImages( sitesDir ) {
	let entries = [];
	try {
		entries = readdirSync( sitesDir, { withFileTypes: true } );
	} catch {
		return [];
	}
	return entries
		.filter( ( e ) => e.isDirectory() )
		.flatMap( ( e ) => walk( path.join( sitesDir, e.name, 'wp-content' ) ) );
}

function walk( dir, out = [] ) {
	let entries = [];
	try {
		entries = readdirSync( dir, { withFileTypes: true } );
	} catch {
		return out;
	}
	for ( const entry of entries ) {
		const file = path.join( dir, entry.name );
		if ( SKIP.test( file + path.sep ) ) continue;
		if ( entry.isDirectory() ) walk( file, out );
		// A theme's screenshot file is its thumbnail in the admin, not site imagery.
		else if (
			IMAGE.test( entry.name ) &&
			! DERIVED.test( entry.name ) &&
			! /^screenshot\./.test( entry.name )
		)
			out.push( file );
	}
	return out;
}

// A file's name without folder, extension, or the -1/-2 WordPress adds to a
// name it already has, so a drawn hero.webp matches uploads/2026/12/hero-1.webp.
const stem = ( file ) =>
	path
		.basename( file )
		.replace( /\.\w+$/, '' )
		.replace( /-\d+$/, '' )
		.toLowerCase();

// Studio's tool, the bench tool as Claude Code and Codex name it, or agy's
// call_mcp_tool naming it.
const isImageTool = ( e ) =>
	/(^|__)generate_images$/.test( e.name ?? '' ) ||
	( e.name === 'call_mcp_tool' && /generate_images/.test( e.text ) );
// A download of an image: curl or wget with an image URL or an image file to write.
const DOWNLOAD = /\b(curl|wget)\b/;
const IMAGE_REF =
	/[\w.-]+\.(jpe?g|png|webp|avif|gif)\b|images\.unsplash\.com|images\.pexels\.com|picsum\.photos/i;
const DRAWN = /ImageDraw|from PIL|cairosvg|rsvg-convert .*-o/;

// The file names an image tool call or a download wrote.
function namesIn( text ) {
	return ( text.match( /[\w.-]+\.(jpe?g|png|webp|avif|gif)\b/gi ) ?? [] ).map( stem );
}

// count: distinct images (same bytes count once). ai: of those, the ones an
// image tool drew; downloaded: the ones fetched with curl or wget.
// source: 'ai' (an image model), 'stock' (downloaded), 'ai+stock', 'drawn'
// (made with code, e.g. PIL), 'other' (no known maker), or 'none'.
export function imageStats( sitesDir, toolEvents = [] ) {
	const files = siteImages( sitesDir );
	const byHash = new Map();
	for ( const file of files ) {
		let hash;
		try {
			hash = createHash( 'sha1' ).update( readFileSync( file ) ).digest( 'hex' );
		} catch {
			continue;
		}
		if ( ! byHash.has( hash ) ) byHash.set( hash, [] );
		byHash.get( hash ).push( stem( file ) );
	}
	// Escaped line breaks would glue a command to the word before it.
	const inputs = toolEvents.map( ( e ) => ( {
		name: e.toolName,
		text: JSON.stringify( e.input ?? '' ).replace( /\\[nrt]/g, ' ' ),
	} ) );
	const toolCalls = inputs.filter( isImageTool );
	const codexImagegen = inputs.some(
		( e ) => /generated_images|imagegen/.test( e.text ) && ! /SKILL\.md/.test( e.text )
	);
	const downloads = inputs.filter( ( e ) => DOWNLOAD.test( e.text ) && IMAGE_REF.test( e.text ) );
	const drawnNames = new Set( toolCalls.flatMap( ( e ) => namesIn( e.text ) ) );
	const downloadNames = new Set( downloads.flatMap( ( e ) => namesIn( e.text ) ) );

	let ai = 0;
	let downloaded = 0;
	for ( const names of byHash.values() ) {
		if ( names.some( ( n ) => drawnNames.has( n ) ) ) ai++;
		else if ( names.some( ( n ) => downloadNames.has( n ) ) ) downloaded++;
	}
	const count = byHash.size;
	const madeByAi = ai > 0 || ( count > 0 && ( toolCalls.length > 0 || codexImagegen ) );
	const madeByDownload = downloaded > 0 || ( count > 0 && downloads.length > 0 && ! madeByAi );
	const drawn = inputs.some( ( e ) => DRAWN.test( e.text ) );
	const source =
		count === 0
			? 'none'
			: madeByAi && madeByDownload
			? 'ai+stock'
			: madeByAi
			? 'ai'
			: madeByDownload
			? 'stock'
			: drawn
			? 'drawn'
			: 'other';
	return { count, files: files.length, ai, downloaded, source, generateCalls: toolCalls.length };
}
