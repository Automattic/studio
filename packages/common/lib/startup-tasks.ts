import fs from 'node:fs';
import path from 'node:path';
import { getLegacyAppDataDirectory } from './config/legacy-import';
import { hideDirectoryOnWindows, isDirectoryHiddenOnWindows } from './hide-dir-windows';
import { isRecord, readConfig } from './config/store';
import { getKeychain } from './keychain';
import { getCertificatesPath, getConfigDirectory, getServerFilesPath } from './well-known-paths';

/**
 * Housekeeping on the files earlier builds left behind, run by every Studio app and the CLI when
 * it starts. Each task checks whether it has anything to do, so running them again is cheap.
 * Config data is brought up to date by the config store instead (`./config/store.ts`).
 */

export interface StartupTask {
	needsToRun: () => Promise< boolean >;
	run: () => Promise< void >;
}

function legacyAppDataPath( ...segments: string[] ): string | undefined {
	const directory = getLegacyAppDataDirectory();
	return directory && path.join( directory, ...segments );
}

// Builds before 1.7.7 kept the HTTPS certificates in Electron's app data folder.
const copyLegacyCertificates: StartupTask = {
	needsToRun: async () => {
		const legacy = legacyAppDataPath( 'certificates' );
		return !! legacy && fs.existsSync( legacy ) && ! fs.existsSync( getCertificatesPath() );
	},
	run: async () => {
		await fs.promises.cp( legacyAppDataPath( 'certificates' )!, getCertificatesPath(), {
			recursive: true,
			verbatimSymlinks: true,
		} );
	},
};

// Once the legacy config was imported, its folder's server files and certificates have copies.
const removeLegacyAppDataFiles: StartupTask = {
	needsToRun: async () => {
		const deprecated = legacyAppDataPath( 'appdata-v1.deprecated.json' );
		return !! deprecated && fs.existsSync( deprecated );
	},
	run: async () => {
		for ( const name of [ 'server-files', 'certificates', 'appdata-v1.deprecated.json' ] ) {
			await fs.promises.rm( legacyAppDataPath( name )!, { recursive: true, force: true } );
		}
	},
};

// Windows hides a folder by its attribute, not a leading dot.
const hideConfigDirectoryOnWindows: StartupTask = {
	needsToRun: async () =>
		process.platform === 'win32' &&
		fs.existsSync( getConfigDirectory() ) &&
		! ( await isDirectoryHiddenOnWindows( getConfigDirectory() ) ),
	run: () => hideDirectoryOnWindows( getConfigDirectory() ),
};

const renameProcessManagerHome: StartupTask = {
	needsToRun: async () =>
		fs.existsSync( path.join( getConfigDirectory(), 'pm2' ) ) &&
		! fs.existsSync( path.join( getConfigDirectory(), 'daemon' ) ),
	run: async () => {
		try {
			await fs.promises.rename(
				path.join( getConfigDirectory(), 'pm2' ),
				path.join( getConfigDirectory(), 'daemon' )
			);
		} catch ( error ) {
			// Another Studio process renamed it first.
			if ( ! fs.existsSync( path.join( getConfigDirectory(), 'daemon' ) ) ) {
				throw error;
			}
		}
	},
};

// Server files the CLI now reads from its bundled `wp-files/` instead of a writable copy.
function getObsoleteServerFiles(): string[] {
	const serverFiles = getServerFilesPath();
	return [
		'skills',
		'sqlite-database-integration',
		'sqlite-command',
		'phpmyadmin',
		'wp-cli.phar',
		path.join( 'wordpress-versions', 'latest', 'available-site-translations.json' ),
		'language-packs',
		'language-packs.lock',
	].map( ( name ) => path.join( serverFiles, name ) );
}

const removeObsoleteServerFiles: StartupTask = {
	needsToRun: async () => getObsoleteServerFiles().some( ( file ) => fs.existsSync( file ) ),
	run: async () => {
		for ( const file of getObsoleteServerFiles() ) {
			await fs.promises.rm( file, { recursive: true, force: true } );
		}
	},
};

// Loads the provider catalog only when a config written before the keychain may hold credentials.
const moveSecretsToKeychain: StartupTask = {
	needsToRun: async () => {
		try {
			const { configs } = ( await readConfig() ).providers;
			return (
				Object.values( configs ).some( ( config ) => isRecord( config ) && ! config.keychain ) &&
				!! ( await getKeychain() ) &&
				( await import( './provider-config' ) ).moveSecretsToKeychain.needsToRun()
			);
		} catch {
			return false;
		}
	},
	run: async () => ( await import( './provider-config' ) ).moveSecretsToKeychain.run(),
};

const STARTUP_TASKS = [
	copyLegacyCertificates,
	removeLegacyAppDataFiles,
	hideConfigDirectoryOnWindows,
	renameProcessManagerHome,
	removeObsoleteServerFiles,
	moveSecretsToKeychain,
];

// Runs the shared tasks, then the app's own. Stops at the first one that fails.
export async function runStartupTasks( appTasks: StartupTask[] = [] ): Promise< void > {
	for ( const task of [ ...STARTUP_TASKS, ...appTasks ] ) {
		if ( await task.needsToRun() ) {
			await task.run();
		}
	}
}
