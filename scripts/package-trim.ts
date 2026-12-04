/**
 * Removes what the packaged app carries but never uses, to keep the download small.
 */
import fs from 'fs';
import path from 'path';
import { globSync } from 'glob';

// Chromium's own UI strings (context menus, dialogs, the spellchecker) for the languages Studio
// is translated into (`supportedLocaleNames` in `packages/common/lib/locale.ts`), plus the
// English and Spanish variants Chromium falls back to. Chromium shows English for the others.
const KEPT_CHROMIUM_LOCALES = new Set( [
	'ar',
	'de',
	'en',
	'en_gb',
	'en_us',
	'es',
	'es_419',
	'fr',
	'he',
	'hu',
	'id',
	'it',
	'ja',
	'ko',
	'nl',
	'pl',
	'pt_br',
	'ru',
	'sv',
	'tr',
	'uk',
	'vi',
	'zh_cn',
	'zh_tw',
] );

function chromiumLocaleOf( fileName: string ): string {
	return path
		.basename( fileName )
		.replace( /\.(lproj|pak)$/, '' )
		.replace( /[-_](FEMININE|MASCULINE|NEUTER)$/, '' )
		.replace( '-', '_' )
		.toLowerCase();
}

/**
 * Deletes Chromium's translations for languages Studio doesn't support: `*.lproj` folders in the
 * framework on macOS, `locales/*.pak` elsewhere.
 */
export function pruneElectronLocales( buildPath: string ) {
	const localeFiles = globSync(
		[ '**/Electron Framework.framework/Versions/A/Resources/*.lproj', 'locales/*.pak' ],
		{ cwd: buildPath, absolute: true }
	);
	for ( const localeFile of localeFiles ) {
		if ( ! KEPT_CHROMIUM_LOCALES.has( chromiumLocaleOf( localeFile ) ) ) {
			fs.rmSync( localeFile, { recursive: true, force: true } );
		}
	}
}

// Files in a production `node_modules` that nothing loads at runtime.
const UNUSED_NODE_MODULES_FILES = [
	'**/@types/**',
	'**/*.d.ts',
	'**/*.d.mts',
	'**/*.d.cts',
	'**/*.map',
	'**/{README,CHANGELOG,HISTORY}*.md',
	// Playwright's trace viewer, recorder and HTML report, which Studio never opens.
	'**/playwright-core/lib/vite/**',
	'**/playwright-core/types/**',
];

export function pruneNodeModules( nodeModulesPath: string ) {
	const unused = globSync( UNUSED_NODE_MODULES_FILES, {
		cwd: nodeModulesPath,
		absolute: true,
		nodir: true,
		dot: true,
	} );
	for ( const file of unused ) {
		fs.rmSync( file, { force: true } );
	}
}
