/**
 * HTML made into the editable blocks the block editor makes from it, with the
 * Blocks Engine PHP transformer in the site's WordPress. Each block the
 * content already has is kept as written, unless an HTML element wraps it.
 *
 * The convert_to_blocks tool converts a file or post on request; a theme
 * template or part written with HTML that no block holds, and a post saved with
 * it by any route, is converted as it is written (convertLooseHtml()).
 */
import { createHash } from 'crypto';
import { mkdir, readFile, rm, writeFile } from 'fs/promises';
import path from 'path';
import { BLOCK_DELIMITER } from '@studio/agent/node/block-validator';
import { readSiteFile, resolveSiteFile } from '@studio/agent/node/site-file';
import { getSiteFileWriteRefusal } from '@studio/agent/node/site-file-guards';
import { wpEvalJson } from '@studio/agent/node/tools/utils';
import type { HostSite, StudioAgentHost } from '@studio/agent/node/host';
import type { SiteFile } from '@studio/agent/node/site-file';

export interface SupportStylesheet {
	placement: string;
	target: string;
	content: string;
}

interface Conversion {
	original: string;
	status: string;
	serialized: string;
	stylesheets: SupportStylesheet[];
	diagnostics: Record< string, number >;
	openAtEnd: number;
	lost: { words: string[]; images: string[]; blocks: string[] };
	stylesheetDirectory: string;
}

// Converts `$data['content']` with the
// Blocks Engine PHP transformer in the site's WordPress, so core's block parser
// and serializer build the result. The theme's own stylesheets, as WordPress
// enqueues them on the front end, and its theme.json styles tell the
// transformer how the HTML looks.
// What the page shows before and after (do_blocks()) is compared word for word
// and image for image.
const CONVERT = `require_once $data['bootstrap'];
$original = (string) $data['content'];
do_action( 'wp_enqueue_scripts' );
$styles = wp_styles();
$styles->all_deps( $styles->queue );
$roots = array( get_stylesheet_directory_uri() => get_stylesheet_directory(), get_template_directory_uri() => get_template_directory() );
$css = '';
foreach ( $styles->to_do as $handle ) {
	$src = (string) ( $styles->registered[ $handle ]->src ?? '' );
	foreach ( $roots as $uri => $dir ) {
		if ( str_starts_with( $src, $uri . '/' ) ) {
			$file = $dir . substr( strtok( $src, '?' ), strlen( $uri ) );
			$css .= ( is_readable( $file ) ? file_get_contents( $file ) : '' ) . "\\n" . implode( "\\n", (array) $styles->get_data( $handle, 'after' ) ) . "\\n";
		}
	}
}
// The global styles WordPress prints on every page (theme.json), and the block
// gap its layouts space blocks with, which the converted blocks are given.
$css .= wp_get_global_stylesheet() . "\\n";
// The blocks the content already has are kept as written; only HTML no block owns is converted.
$options = array( 'static_css' => $css, 'preserve_block_markup' => true );
$block_gap = wp_get_global_styles( array( 'spacing', 'blockGap' ) );
if ( is_string( $block_gap ) && '' !== $block_gap ) {
	$options['host_block_gap'] = $block_gap;
}
$result = ( new Automattic\\BlocksEngine\\PhpTransformer\\HtmlToBlocks\\HtmlTransformer() )->transform( $original, $options )->toArray();
$visible = static function ( string $html ): array {
	$text = preg_replace( '/<[^>]+>/', ' ', preg_replace( '@<(script|style)[^>]*?>.*?</\\\\1>@si', '', $html ) );
	$words = preg_split( '/\\s+/u', html_entity_decode( $text, ENT_QUOTES | ENT_HTML5, 'UTF-8' ), -1, PREG_SPLIT_NO_EMPTY );
	$images = array();
	$tags = new WP_HTML_Tag_Processor( $html );
	while ( $tags->next_tag( 'img' ) ) {
		$images[] = (string) $tags->get_attribute( 'src' );
	}
	return array( array_count_values( $words ), array_count_values( $images ) );
};
$serialized = (string) ( $result['serialized_blocks'] ?? '' );
// WP_Block_Parser closes the innermost open block at any block closer. When the
// content ends with more than one block still open, add_block_from_stack()
// gives each of them the rest of the document, and the page shows that content
// more than once. The markup's own HTML, without its block delimiters, is then
// what the conversion keeps.
$tokens = new WP_Block_Parser();
$tokens->document = $original;
$tokens->offset = 0;
$open = 0;
$html = '';
while ( true ) {
	list( $type, , , $start, $length ) = $tokens->next_token();
	if ( 'no-more-tokens' === $type || ( 'block-closer' === $type && 0 === $open ) ) {
		$html .= substr( $original, $tokens->offset );
		break;
	}
	$html .= substr( $original, $tokens->offset, $start - $tokens->offset );
	$tokens->offset = $start + $length;
	$open += array( 'block-opener' => 1, 'block-closer' => -1 )[ $type ] ?? 0;
}
$open_at_end = $open > 1 ? $open : 0;
list( $words_before, $images_before ) = $visible( $open_at_end ? $html : do_blocks( $original ) );
list( $words_after, $images_after ) = $visible( do_blocks( $serialized ) );
$lost = static fn( array $before, array $after ): array => array_keys( array_filter( $before, static fn( $count, $item ) => $count > ( $after[ $item ] ?? 0 ), ARRAY_FILTER_USE_BOTH ) );
// Each block the content had (parse_blocks()), by name: the engine keeps them
// as written unless block delimiters sit inside an HTML element, when it
// converts the whole content as HTML and they are gone.
$block_names = static function ( array $blocks ) use ( &$block_names ): array {
	$names = array();
	foreach ( $blocks as $block ) {
		if ( isset( $block['blockName'] ) ) {
			$names[] = $block['blockName'];
		}
		array_push( $names, ...$block_names( $block['innerBlocks'] ) );
	}
	return $names;
};
$diagnostics = array();
foreach ( (array) ( $result['diagnostics'] ?? array() ) as $diagnostic ) {
	$code = (string) ( $diagnostic['code'] ?? 'diagnostic' );
	$diagnostics[ $code ] = ( $diagnostics[ $code ] ?? 0 ) + 1;
}
$stylesheets = array();
foreach ( (array) ( $result['assets'] ?? array() ) as $asset ) {
	if ( 'stylesheet' === ( $asset['role'] ?? '' ) && in_array( $asset['stylesheet_placement'] ?? '', array( 'before-author', 'after-author' ), true ) ) {
		$stylesheets[] = array( 'placement' => $asset['stylesheet_placement'], 'target' => (string) ( $asset['stylesheet_target'] ?? 'both' ), 'content' => (string) $asset['content'] );
	}
}
echo wp_json_encode( array(
	'original' => $original,
	'status' => (string) ( $result['status'] ?? '' ),
	'serialized' => $serialized,
	'stylesheets' => $stylesheets,
	'diagnostics' => (object) $diagnostics,
	'openAtEnd' => $open_at_end,
	'lost' => array(
		'words' => $lost( $words_before, $words_after ),
		'images' => $lost( $images_before, $images_after ),
		'blocks' => $lost( array_count_values( $block_names( parse_blocks( $original ) ) ), array_count_values( $block_names( parse_blocks( $serialized ) ) ) ),
	),
	'stylesheetDirectory' => get_stylesheet_directory(),
) );`;

const SUPPORT_DIRECTORY = 'assets/css/blocks-engine';
const SUPPORT_LOADER = 'blocks-engine-styles.php';

// Loads the support stylesheets in the places the engine gives them: a
// before-author sheet ahead of the theme's own styles and an after-author sheet
// after them, on the front end and in the editor as each sheet's target says.
const SUPPORT_LOADER_PHP = `<?php
/**
 * Loads the support stylesheets Blocks Engine returned when Studio converted HTML in this theme to blocks.
 * Each file is named <placement>.<target>.<hash>.css: before-author sheets load ahead of the theme's
 * stylesheets and after-author sheets after them, on the front end (target both or frontend) and in
 * the editor (target both or editor).
 */

function blocks_engine_support_styles( string $placement, string $context ): void {
	foreach ( glob( __DIR__ . '/${ SUPPORT_DIRECTORY }/' . $placement . '.*.css' ) ?: array() as $file ) {
		list( , $target, $hash ) = explode( '.', basename( $file, '.css' ) );
		if ( 'both' === $target || $context === $target ) {
			wp_enqueue_style( 'blocks-engine-' . $placement . '-' . $hash, get_theme_file_uri( '${ SUPPORT_DIRECTORY }/' . basename( $file ) ), array(), null );
		}
	}
}

add_action( 'wp_enqueue_scripts', static fn() => blocks_engine_support_styles( 'before-author', 'frontend' ), 1 );
add_action( 'wp_enqueue_scripts', static fn() => blocks_engine_support_styles( 'after-author', 'frontend' ), PHP_INT_MAX );
add_action( 'enqueue_block_assets', static fn() => is_admin() && blocks_engine_support_styles( 'before-author', 'editor' ), 1 );
add_action( 'enqueue_block_assets', static fn() => is_admin() && blocks_engine_support_styles( 'after-author', 'editor' ), PHP_INT_MAX );
`;

const REQUIRE_LOADER = `require_once __DIR__ . '/${ SUPPORT_LOADER }';`;

// Which support stylesheets each converted source (a post, or a file of the
// theme) holds, so a source converted again replaces its own and a sheet no
// source holds any longer leaves the theme, as the loader loads every sheet.
const SUPPORT_MANIFEST = `${ SUPPORT_DIRECTORY }/sources.json`;

// Writes \`text\` to \`file\` unless it already holds it, so a conversion that
// returns the stylesheets an earlier one installed changes no theme file, and
// the checks of a changed theme's PHP do not run again. Whether it wrote.
async function writeChanged( file: string, text: string ): Promise< boolean > {
	if ( ( await readFile( file, 'utf8' ).catch( () => undefined ) ) === text ) {
		return false;
	}
	await writeFile( file, text );
	return true;
}

/**
 * Writes the support stylesheets of \`source\`'s conversion into the theme, one
 * file per placement and target in the engine's order, removes the ones no
 * source holds any longer, and has the theme's functions.php load them.
 * Returns the files written, relative to the theme.
 */
export async function installSupportStylesheets(
	themeDirectory: string,
	stylesheets: SupportStylesheet[],
	source: string
): Promise< string[] > {
	const groups = new Map< string, string[] >();
	for ( const { placement, target, content } of stylesheets ) {
		const key = `${ placement }.${ target }`;
		groups.set( key, [ ...( groups.get( key ) ?? [] ), content ] );
	}
	const manifestPath = path.join( themeDirectory, SUPPORT_MANIFEST );
	const manifest = JSON.parse(
		await readFile( manifestPath, 'utf8' ).catch( () => '{}' )
	) as Record< string, string[] >;
	if ( groups.size === 0 && ! manifest[ source ] ) {
		return [];
	}
	await mkdir( path.join( themeDirectory, SUPPORT_DIRECTORY ), { recursive: true } );
	const written: string[] = [];
	const files: string[] = [];
	for ( const [ key, contents ] of groups ) {
		const css = contents.join( '\n' );
		const hash = createHash( 'sha256' ).update( css ).digest( 'hex' ).slice( 0, 16 );
		const file = `${ SUPPORT_DIRECTORY }/${ key }.${ hash }.css`;
		files.push( file );
		if ( await writeChanged( path.join( themeDirectory, file ), css ) ) {
			written.push( file );
		}
	}
	const held = new Set( Object.values( { ...manifest, [ source ]: files } ).flat() );
	for ( const file of manifest[ source ] ?? [] ) {
		if ( ! held.has( file ) ) {
			await rm( path.join( themeDirectory, file ), { force: true } );
		}
	}
	if ( files.length ) {
		manifest[ source ] = files;
	} else {
		delete manifest[ source ];
	}
	await writeChanged( manifestPath, `${ JSON.stringify( manifest, null, '\t' ) }\n` );
	if ( ! files.length ) {
		return written;
	}
	if ( await writeChanged( path.join( themeDirectory, SUPPORT_LOADER ), SUPPORT_LOADER_PHP ) ) {
		written.push( SUPPORT_LOADER );
	}
	const functionsPath = path.join( themeDirectory, 'functions.php' );
	const functions = await readFile( functionsPath, 'utf8' ).catch( () => undefined );
	if ( ! functions?.includes( REQUIRE_LOADER ) ) {
		const base = functions?.trimEnd() ?? '<?php';
		const open = base.endsWith( '?>' ) ? '\n<?php ' : '\n\n';
		await writeFile( functionsPath, `${ base }${ open }${ REQUIRE_LOADER }\n` );
		written.push( 'functions.php' );
	}
	return written;
}

export async function writeRefusal(
	host: StudioAgentHost,
	filePath: string
): Promise< string | undefined > {
	const siteFile = resolveSiteFile( filePath );
	return siteFile ? getSiteFileWriteRefusal( host, siteFile ) : undefined;
}

/** A conversion's result from the engine, and what the page would lose, in words. */
export interface ConvertedMarkup extends Conversion {
	engine: string;
	// What the page (do_blocks()) would lose, when it would lose anything.
	loss?: string;
}

/** Converts `content` with Blocks Engine in the site's WordPress. */
export async function convertWithBlocksEngine(
	host: StudioAgentHost,
	site: HostSite,
	content: string,
	onProgress: ( message: string ) => void = () => {}
): Promise< ConvertedMarkup > {
	if ( ! host.blocksEngine ) {
		throw new Error( 'Blocks Engine is not available here.' );
	}
	onProgress( 'Preparing Blocks Engine' );
	const transformer = await host.blocksEngine();
	onProgress( `Converting with Blocks Engine ${ transformer.version }` );
	const conversion = await wpEvalJson< Conversion >( host, site, CONVERT, {
		bootstrap: transformer.bootstrap,
		content,
	} );
	const diagnostics = Object.entries( conversion.diagnostics )
		.map( ( [ code, count ] ) => `${ code } ×${ count }` )
		.join( ', ' );
	const engine = [
		`Blocks Engine ${ transformer.version }: ${ conversion.status }${
			diagnostics ? ` (${ diagnostics })` : ''
		}`,
		conversion.openAtEnd
			? `The block markup ends with ${ conversion.openAtEnd } blocks open, so WordPress (WP_Block_Parser) shows the content after them more than once; the conversion was compared with the markup's own HTML.`
			: undefined,
	]
		.filter( Boolean )
		.join( '\n' );
	const { words, images, blocks } = conversion.lost;
	const loss =
		[
			words.length && `${ words.length } word(s): ${ words.slice( 0, 30 ).join( ' ' ) }`,
			images.length && `${ images.length } image(s): ${ images.join( ', ' ) }`,
			blocks.length &&
				`its ${ blocks.join(
					', '
				) } block(s), which sit inside an HTML element: Blocks Engine keeps a block as written when it is not inside one`,
		]
			.filter( Boolean )
			.join( ', and ' ) || undefined;
	return { ...conversion, engine, loss };
}

/**
 * Whether block markup holds HTML outside every block, which a page shows as
 * written and the block editor opens as a Classic block, and whether it ends
 * with blocks open, whose content WordPress (WP_Block_Parser) shows more than once.
 */
export function blockShape( content: string ): { looseHtml: boolean; leftOpen: boolean } {
	let depth = 0;
	let from = 0;
	let looseHtml = false;
	for ( const match of content.matchAll( BLOCK_DELIMITER ) ) {
		looseHtml ||= depth === 0 && /<[a-z]/i.test( content.slice( from, match.index ) );
		const [ , closer, , , , , isVoid ] = match;
		if ( ! isVoid ) {
			depth = Math.max( 0, depth + ( closer ? -1 : 1 ) );
		}
		from = match.index + match[ 0 ].length;
	}
	return {
		looseHtml: looseHtml || ( depth === 0 && /<[a-z]/i.test( content.slice( from ) ) ),
		leftOpen: depth !== 0,
	};
}

/**
 * Converts the HTML that no block holds in `content`, written to `label`, to
 * blocks, and adds the support stylesheets the conversion returns to the active
 * theme. Returns nothing when every bit of HTML is in a block; the converted
 * content, or what kept it from being converted, otherwise.
 */
export async function convertLooseHtml(
	host: StudioAgentHost,
	site: HostSite,
	content: string,
	label: string,
	source: string
): Promise< { content?: string; note: string } | undefined > {
	if ( ! host.blocksEngine || ! blockShape( content ).looseHtml ) {
		return undefined;
	}
	const unconverted = `${ label } holds HTML that no block holds, which the block editor opens as a Classic block. Studio did not convert it to blocks:`;
	let conversion: ConvertedMarkup;
	try {
		conversion = await convertWithBlocksEngine( host, site, content );
	} catch ( error ) {
		return {
			note: `${ unconverted } Blocks Engine failed (${
				error instanceof Error ? error.message : String( error )
			}).`,
		};
	}
	const refusal =
		! conversion.loss && conversion.stylesheets.length
			? await writeRefusal( host, path.join( conversion.stylesheetDirectory, 'functions.php' ) )
			: undefined;
	if ( conversion.loss || refusal ) {
		return {
			note: `${ unconverted } ${
				conversion.loss
					? `converted, the page (do_blocks()) would lose ${ conversion.loss }`
					: refusal
			}.\n${ conversion.engine }`,
		};
	}
	const stylesheets = await installSupportStylesheets(
		conversion.stylesheetDirectory,
		conversion.stylesheets,
		source
	);
	return {
		content: conversion.serialized,
		note: [
			`Studio converted the HTML in ${ label } that no block held to blocks, keeping its blocks as written. ${ conversion.engine }`,
			stylesheets.length
				? `Support stylesheets in ${ conversion.stylesheetDirectory }: ${ stylesheets.join(
						', '
				  ) }`
				: undefined,
		]
			.filter( Boolean )
			.join( '\n' ),
	};
}

/** A theme template or part just written with HTML that no block holds, converted to blocks. */
export async function convertWrittenTemplate(
	host: StudioAgentHost,
	siteFile: SiteFile
): Promise< string[] > {
	if ( ! /^(templates|parts)\/[^/]+\.html$/.test( siteFile.theme?.file ?? '' ) ) {
		return [];
	}
	const converted = await convertLooseHtml(
		host,
		await host.sites.resolve( siteFile.siteRoot ),
		readSiteFile( siteFile ),
		siteFile.relativePath,
		siteFile.relativePath
	);
	if ( converted?.content !== undefined ) {
		await writeFile( path.join( siteFile.siteRoot, siteFile.relativePath ), converted.content );
	}
	return converted ? [ converted.note ] : [];
}
