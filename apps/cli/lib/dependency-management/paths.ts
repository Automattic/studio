import fs from 'fs';
import path from 'path';
import { getConfiguredPhpBinaryPackageId } from '@studio/common/lib/php-binary-metadata';
import { getPhpBinaryRoot, getServerFilesPath } from '@studio/common/lib/well-known-paths';
import { isSupportedPHPVersion, type SupportedPHPVersion } from '@studio/common/types/php-versions';

const PHP_BINARY_FILENAME = process.platform === 'win32' ? 'php.exe' : 'php';

function getExactPhpBinaryPath( version: string ): string {
	return path.join( getPhpBinaryRoot(), version, PHP_BINARY_FILENAME );
}

// PHP binaries live in ~/.studio/php-bin/<package-id>/. The default version also ships with
// Studio and is copied into this writable location by a CLI migration.
export function getPhpBinaryPath( version: SupportedPHPVersion | string ): string {
	if ( ! isSupportedPHPVersion( version ) ) {
		return getExactPhpBinaryPath( version );
	}

	const packageId = getConfiguredPhpBinaryPackageId( version );
	return getExactPhpBinaryPath( packageId ?? version );
}

// Marks the build as in use, so another Studio version sharing php-bin keeps it.
export function markPhpBinaryUsed( version: SupportedPHPVersion | string ): void {
	try {
		const now = new Date();
		fs.utimesSync( path.dirname( getPhpBinaryPath( version ) ), now, now );
	} catch {
		// Not installed yet, or read-only: nothing to keep.
	}
}

const WP_CLI_PHAR_FILENAME = 'wp-cli.phar';
const SQLITE_COMMAND_DIRNAME = 'sqlite-command';

// The `wp-files` directory ships alongside the bundled CLI code (`dist/cli/wp-files`). Vite
// emits all chunks to the same output dir so `import.meta.dirname` works from any module.
export function getWpFilesPath(): string {
	return path.join( import.meta.dirname, 'wp-files' );
}

export function getWordPressVersionPath( version: string ): string {
	return path.join( getServerFilesPath(), 'wordpress-versions', version );
}

type BundledManifest = {
	wordpressVersion: string;
	phpMyAdminHash: string;
};

let bundledManifest: BundledManifest | undefined;

// Written by `scripts/download-wp-server-files.ts`. Undefined in a build made without it.
export function readBundledManifest(): BundledManifest | undefined {
	if ( ! bundledManifest ) {
		try {
			bundledManifest = JSON.parse(
				fs.readFileSync( path.join( getWpFilesPath(), 'manifest.json' ), 'utf8' )
			) as BundledManifest;
		} catch {
			return undefined;
		}
	}
	return bundledManifest;
}

// The latest WordPress ships zipped, with everything under `wordpress/`, and is unpacked into
// `getWordPressVersionPath( 'latest' )`.
export function getBundledWordPressZipPath(): string {
	return path.join( getWpFilesPath(), 'latest', 'wordpress.zip' );
}

// reprint.phar ships read-only with the CLI bundle (downloaded into `wp-files` at build time).
export function getReprintPharPath(): string {
	return path.join( getWpFilesPath(), 'reprint', 'reprint.phar' );
}

// WP-CLI ships read-only with the CLI bundle. No writable cache needed.
export function getWpCliPharPath(): string {
	return path.join( getWpFilesPath(), 'wp-cli', WP_CLI_PHAR_FILENAME );
}

// SQLite command ships read-only with the CLI bundle. No writable cache needed.
export function getSqliteCommandPath(): string {
	return path.join( getWpFilesPath(), SQLITE_COMMAND_DIRNAME );
}

// Language packs ship as one `{locale}.zip` per bundled locale, unpacked into a new site's
// `wp-content/languages/` directory.
export function getLanguagePacksPath(): string {
	return path.join( getWpFilesPath(), 'latest', 'languages' );
}

// AI instructions ship read-only with the CLI bundle and are installed into each site's
// `.agents/skills/` directory on site create/start. No writable cache needed — the bundled
// directory is treated as the source of truth.
export function getAiInstructionsPath(): string {
	return path.join( getWpFilesPath(), 'skills' );
}

// phpMyAdmin ships zipped, with everything under `phpmyadmin/`. Sites serve it from
// `getPhpMyAdminVersionsPath()/<hash>`, where it's unpacked on first use; see `phpmyadmin.ts`.
export function getBundledPhpMyAdminZipPath(): string {
	return path.join( getWpFilesPath(), 'phpmyadmin.zip' );
}

// Not `server-files/phpmyadmin`: migration 04, in this CLI and older ones, deletes that path.
export function getPhpMyAdminVersionsPath(): string {
	return path.join( getServerFilesPath(), 'phpmyadmin-versions' );
}

// The plugin and theme zips from WordPress.org that Blueprints install, kept between site
// creations; see `wporg-packages.ts`.
export function getWpOrgPackagesPath(): string {
	return path.join( getServerFilesPath(), 'wporg-packages' );
}

// The Blueprint bundles downloaded from the Blueprint Library, kept between site creations.
export function getBlueprintBundlesPath(): string {
	return path.join( getServerFilesPath(), 'blueprint-bundles' );
}

export function getBlueprintsPharPath(): string {
	return path.join( getWpFilesPath(), 'blueprints', 'blueprints.phar' );
}

// Studio's own PHP helper scripts ship read-only with the CLI bundle under
// `dist/cli/php` (copied from `apps/cli/php` at build time by the `write-dist-extras`
// vite plugin). `import.meta.dirname` resolves to the bundle output dir.
function getBundledPhpPath(): string {
	return path.join( import.meta.dirname, 'php' );
}

// PHP driver that imports a WordPress export (WXR) file via the wordpress-importer plugin.
export function getBundledWxrImportScriptPath(): string {
	return path.join( getBundledPhpPath(), 'import-wxr.php' );
}

// The `sendmail_path` script that saves the email a site sends (see `@studio/common/sites/site-email`).
export function getBundledSendmailScriptPath(): string {
	return path.join( getBundledPhpPath(), 'sendmail.php' );
}

// WordPress Studio's own plugin, which previews carry, see `lib/studio-plugin.ts`.
export function getBundledStudioPluginPath(): string {
	return path.join( getBundledPhpPath(), 'wp-studio' );
}

// PHP driver that runs a Simply Static export from WP-CLI, see `lib/static-export.ts`.
export function getBundledStaticExportScriptPath(): string {
	return path.join( getBundledPhpPath(), 'static-export.php' );
}

// The Simply Static plugin's zip from WordPress.org, holding a `simply-static/` folder, saved into
// `wp-files/` at install time like the wordpress-importer plugin below. Used to generate static
// exports without installing it into the site.
export function getBundledSimplyStaticZipPath(): string {
	return path.join( getWpFilesPath(), 'simply-static.zip' );
}

// The official wordpress-importer plugin's zip, holding a `wordpress-importer/` folder, saved into
// `wp-files/` at install time via the `FILES_TO_DOWNLOAD` registry in
// `scripts/download-wp-server-files.ts` and shipped in the CLI bundle. Unpacked into the site's
// `wp-content/plugins` before running a WXR import so the import works offline.
export function getBundledWordPressImporterZipPath(): string {
	return path.join( getWpFilesPath(), 'wordpress-importer.zip' );
}
