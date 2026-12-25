import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { rewriteJson } from './json-text';
import { downloadThemeFonts, fetchOk, slugify, type ThemeFontFace } from './theme-fonts';

interface FontFamilyPreset {
	slug?: string;
	name?: string;
	fontFamily?: string;
	fontFace?: unknown[];
}

export interface SelfHostedFonts {
	/** Families whose font files were downloaded and declared. */
	hosted: string[];
	/** Of those, the families whose fontFace named files the browser cannot load. */
	missing: string[];
	/** Families whose fontFace named font files by URL, now downloaded into the theme. */
	downloaded: string[];
	/** Families whose first font Google Fonts had no files for, with why. */
	failed: { family: string; font: string; error: string }[];
}

// Every weight from 100 to 900, upright and italic. Google Fonts' css API,
// unlike css2, serves those of them a family has and leaves out the rest, so
// one request names all of a family's files: one per style and subset for a
// variable font, whose weights share it.
const ALL_STYLES = [ 100, 200, 300, 400, 500, 600, 700, 800, 900 ]
	.flatMap( ( weight ) => [ weight, `${ weight }i` ] )
	.join( ',' );

// Whether a family's fontFace names a file the browser cannot load. WordPress
// serves a "file:./" source from the theme or its parent: WP_Font_Face_Resolver's
// to_theme_file_uri() (wp-includes/fonts/class-wp-font-face-resolver.php) takes
// it through get_theme_file_uri() (wp-includes/link-template.php). It gives the
// browser any other source as written, so another file: path loads nothing, and
// a URL loads what its host serves.
async function namesMissingFiles( family: FontFamilyPreset, dirs: string[] ): Promise< boolean > {
	const files = ( family.fontFace ?? [] ).flatMap( ( face ) => {
		const src = ( face as { src?: unknown } )?.src;
		return ( Array.isArray( src ) ? src : [ src ] ).filter(
			( file ): file is string => typeof file === 'string'
		);
	} );
	const found = await Promise.all(
		files.map( async ( file ) => {
			if ( /^https?:\/\//.test( file ) ) {
				// A host that cannot be reached may serve it to visitors.
				return fetch( file ).then(
					( response ) => response.ok,
					() => true
				);
			}
			if ( ! file.startsWith( 'file:./' ) ) {
				return ! file.startsWith( 'file:' );
			}
			for ( const dir of dirs ) {
				if (
					await access( path.join( dir, file.slice( 'file:./'.length ) ) ).then(
						() => true,
						() => false
					)
				) {
					return true;
				}
			}
			return false;
		} )
	);
	return found.includes( false );
}

// Writes a file, with the folders it needs.
async function writeFontFile( file: string, data: Uint8Array ): Promise< void > {
	await mkdir( path.dirname( file ), { recursive: true } );
	await writeFile( file, data );
}

// Downloads the font files a family's fontFace names by URL into the theme's
// assets/fonts and names them as "file:./" sources, as the Font Library keeps
// each font it installs as a file on the site (wp_font_dir() in
// wp-includes/fonts.php). Returns whether it downloaded any; a file its host
// does not serve now is left as written. A source that is a stylesheet, as a
// Google Fonts css2 URL is, names the font files: its faces take the place of
// the face that named it.
async function downloadSources(
	family: FontFamilyPreset,
	font: string | undefined,
	themeDir: string
): Promise< boolean > {
	let downloaded = false;
	const familySlug = slugify( family.slug ?? family.name ?? 'font' );
	const stylesheets = new Map< unknown, string >();
	for ( const face of family.fontFace ?? [] ) {
		const holder = face as { src?: unknown };
		const sources = Array.isArray( holder.src ) ? holder.src : [ holder.src ];
		const local = await Promise.all(
			sources.map( async ( written ) => {
				// WordPress takes a src as a bare URL and drops one whose extension is
				// not a font format (WP_Font_Face::order_src() in
				// wp-includes/fonts/class-wp-font-face.php), so a CSS url() loads nothing.
				const source =
					typeof written === 'string'
						? written.match( /^\s*url\(\s*['"]?([^'")\s]+)/ )?.[ 1 ] ?? written
						: written;
				if ( typeof source !== 'string' || ! /^https?:\/\//.test( source ) ) {
					return written;
				}
				const file = path.posix.join(
					'assets',
					'fonts',
					familySlug,
					path.posix.basename( new URL( source ).pathname )
				);
				try {
					const response = await fetchOk( source );
					if ( response.headers.get( 'content-type' )?.includes( 'text/css' ) ) {
						stylesheets.set( face, source );
						return written;
					}
					await writeFontFile(
						path.join( themeDir, file ),
						new Uint8Array( await response.arrayBuffer() )
					);
				} catch {
					return written;
				}
				downloaded = true;
				return `file:./${ file }`;
			} )
		);
		holder.src = Array.isArray( holder.src ) ? local : local[ 0 ];
	}
	if ( stylesheets.size ) {
		const faces = new Map< string, ThemeFontFace >();
		for ( const url of new Set( stylesheets.values() ) ) {
			const byFamily = await downloadThemeFonts( url, themeDir, writeFontFile ).catch( () => null );
			if ( ! byFamily ) continue;
			// The faces of this family, when the stylesheet declares several.
			for ( const face of ( font && byFamily[ font ] ) || Object.values( byFamily ).flat() ) {
				faces.set( face.src[ 0 ], face );
			}
		}
		if ( faces.size ) {
			family.fontFace = [
				...( family.fontFace ?? [] ).filter( ( face ) => ! stylesheets.has( face ) ),
				...faces.values(),
			];
			downloaded = true;
		}
	}
	return downloaded;
}

// The theme's folder, then its parent's, by the Template header of its style.css.
async function themeDirs( themeDir: string ): Promise< string[] > {
	const css = await readFile( path.join( themeDir, 'style.css' ), 'utf8' ).catch( () => '' );
	const parent = css.match( /^[ \t/*#@]*Template:(.*)$/im )?.[ 1 ].trim();
	return parent ? [ themeDir, path.join( path.dirname( themeDir ), parent ) ] : [ themeDir ];
}

/**
 * Self-hosts a theme's fonts: each font family preset in its theme.json that
 * declares no font files, or names files the browser cannot load, gets them
 * from Google Fonts, in every weight and style the family has, downloaded into
 * assets/fonts and declared as its `fontFace`. Font files a fontFace names by
 * URL are downloaded into assets/fonts too.
 */
export async function selfHostThemeJsonFonts( themeDir: string ): Promise< SelfHostedFonts > {
	const themeJsonPath = path.join( themeDir, 'theme.json' );
	const written = await readFile( themeJsonPath, 'utf8' );
	const themeJson = JSON.parse( written );
	const families: FontFamilyPreset[] = themeJson?.settings?.typography?.fontFamilies ?? [];
	const result: SelfHostedFonts = { hosted: [], missing: [], downloaded: [], failed: [] };
	const dirs = await themeDirs( themeDir );
	for ( const family of families ) {
		// The font the browser asks for first; the preset's name is only its label.
		const font = family.fontFamily
			?.split( ',' )[ 0 ]
			.trim()
			.replace( /^['"]|['"]$/g, '' );
		const name = family.name ?? font;
		if ( await downloadSources( family, font, themeDir ) ) {
			result.downloaded.push( name ?? family.slug ?? '' );
		}
		const missing = !! family.fontFace?.length && ( await namesMissingFiles( family, dirs ) );
		if ( ( family.fontFace?.length && ! missing ) || ! font || ! name ) {
			continue;
		}
		const url = `https://fonts.googleapis.com/css?family=${ font.replace(
			/ /g,
			'+'
		) }:${ ALL_STYLES }&display=swap`;
		try {
			family.fontFace = Object.values(
				await downloadThemeFonts( url, themeDir, writeFontFile )
			).flat();
			result.hosted.push( name );
			if ( missing ) {
				result.missing.push( name );
			}
		} catch ( error ) {
			result.failed.push( {
				family: name,
				font,
				error: error instanceof Error ? error.message : String( error ),
			} );
		}
	}
	if ( result.hosted.length || result.downloaded.length ) {
		await writeFile( themeJsonPath, rewriteJson( written, themeJson ) );
	}
	return result;
}
