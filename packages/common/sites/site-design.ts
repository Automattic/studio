import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
	applyDesignToThemeJson,
	applyThemeJsonToSavedStyles,
	applyThemeToDesign,
	designDrift,
	designSheet,
	fontFamilyName,
	googleFontsUrl,
	parseDesignMd,
	typographyStyles,
	type DesignFix,
} from '@studio/design-md';
import { z } from 'zod';
import { downloadThemeFonts } from '../lib/theme-fonts';

export interface SiteDesign {
	design: string | null;
	themeJson: Record< string, unknown >;
	/** The styles saved in the Site Editor, which WordPress lays over theme.json. */
	savedStyles?: Record< string, unknown > | null;
}

export interface ThemeStyles {
	slug: string;
	saved: Record< string, unknown > | null;
}

/** How a host reads and writes a site's styles in WordPress, through its server or WP-CLI. */
export interface SiteStyles {
	/** The active theme and the styles saved for it in the Site Editor. */
	themeStyles: () => Promise< ThemeStyles >;
	/** The merged core, theme and saved styles, shown when DESIGN.md is unavailable. */
	globalStyles: () => Promise< Record< string, unknown > | null >;
	saveStyles: ( styles: Record< string, unknown > ) => Promise< void >;
}

export const designFixesSchema = z.array(
	z.object( {
		kind: z.enum( [ 'color', 'font-family', 'font-size', 'spacing', 'style-font', 'style-color' ] ),
		slug: z.string(),
		to: z.enum( [ 'theme', 'design' ] ),
	} )
);

interface SiteDesignFiles {
	designPath: string;
	themeDir: string;
	themeJsonPath: string;
	savedStyles: Record< string, unknown > | null;
}

async function readOptionalFile( filePath: string ): Promise< string | null > {
	try {
		return await readFile( filePath, 'utf8' );
	} catch {
		return null;
	}
}

// The theme is only resolved (a request to the site, or a WP-CLI call) once DESIGN.md is known to exist.
async function locateSiteDesign(
	sitePath: string,
	resolveTheme: () => Promise< ThemeStyles >
): Promise< SiteDesignFiles | null > {
	const designPath = path.join( sitePath, 'DESIGN.md' );
	if ( ( await readOptionalFile( designPath ) ) === null ) {
		return null;
	}
	const theme = await resolveTheme().catch( () => null );
	if ( ! theme || ! /^[\w.-]+$/.test( theme.slug ) || theme.slug.startsWith( '.' ) ) {
		return null;
	}
	const themeDir = path.join( sitePath, 'wp-content', 'themes', theme.slug );
	return {
		designPath,
		themeDir,
		themeJsonPath: path.join( themeDir, 'theme.json' ),
		savedStyles: theme.saved,
	};
}

async function readSiteDesignFiles( files: SiteDesignFiles ): Promise< SiteDesign | null > {
	const [ design, themeJson ] = await Promise.all( [
		readOptionalFile( files.designPath ),
		readOptionalFile( files.themeJsonPath ),
	] );
	if ( design === null || themeJson === null ) {
		return null;
	}
	try {
		designSheet( parseDesignMd( design ) );
		return { design, themeJson: JSON.parse( themeJson ), savedStyles: files.savedStyles };
	} catch {
		return null;
	}
}

/**
 * Reads the site's DESIGN.md board with its theme.json and the styles saved in the
 * Site Editor, falling back to WordPress's resolved global styles when the board
 * is unavailable.
 */
export async function readSiteDesign(
	sitePath: string,
	styles: SiteStyles
): Promise< SiteDesign | null > {
	const files = await locateSiteDesign( sitePath, styles.themeStyles );
	const design = files && ( await readSiteDesignFiles( files ) );
	if ( design ) {
		return design;
	}
	const themeJson = await styles.globalStyles();
	return themeJson ? { design: null, themeJson } : null;
}

/**
 * Settles drifts between DESIGN.md and the styles the site renders, downloading
 * the font files of families written to theme.json. Applying DESIGN.md also takes
 * out the Site Editor's saved value where it would still win. Stale fixes are ignored.
 */
export async function fixSiteDesign(
	sitePath: string,
	styles: SiteStyles,
	fixes: DesignFix[]
): Promise< SiteDesign | null > {
	const files = await locateSiteDesign( sitePath, styles.themeStyles );
	const current = files && ( await readSiteDesignFiles( files ) );
	if ( ! files || ! current?.design ) {
		return null;
	}
	const tokens = parseDesignMd( current.design );
	const drift = designDrift( tokens, current.themeJson, current.savedStyles );
	const fixed = ( to: DesignFix[ 'to' ] ) =>
		drift.filter( ( entry ) =>
			fixes.some( ( fix ) => fix.kind === entry.kind && fix.slug === entry.slug && fix.to === to )
		);

	let { savedStyles } = files;
	const toTheme = fixed( 'theme' );
	if ( toTheme.length ) {
		const themeFamilies = (
			( current.themeJson.settings as { typography?: { fontFamilies?: { name?: string }[] } } )
				?.typography?.fontFamilies ?? []
		).map( ( family ) => family.name );
		const families = toTheme
			.filter(
				( entry ) =>
					entry.kind === 'font-family' ||
					( entry.kind === 'style-font' && ! themeFamilies.includes( entry.design ) )
			)
			.map( ( entry ) => entry.design );
		const fontsUrl = googleFontsUrl(
			typographyStyles( tokens )
				.map( ( [ , style ] ) => style )
				.filter( ( style ) => families.includes( fontFamilyName( style.fontFamily ) ) )
		);
		const fontFaces = fontsUrl
			? await downloadThemeFonts( fontsUrl, files.themeDir, async ( file, data ) => {
					await mkdir( path.dirname( file ), { recursive: true } );
					await writeFile( file, data );
			  } )
			: {};
		const themeJson = applyDesignToThemeJson( tokens, current.themeJson, toTheme, fontFaces );
		await writeFile( files.themeJsonPath, JSON.stringify( themeJson, null, '\t' ) + '\n' );
		if ( savedStyles && toTheme.some( ( entry ) => entry.siteEditor ) ) {
			savedStyles = applyThemeJsonToSavedStyles( savedStyles, themeJson, toTheme );
			await styles.saveStyles( savedStyles );
		}
	}

	const toDesign = fixed( 'design' );
	if ( toDesign.length ) {
		await writeFile( files.designPath, applyThemeToDesign( current.design, toDesign ) );
	}

	return readSiteDesignFiles( { ...files, savedStyles } );
}
