import path from 'path';
import { SqliteIntegrationProvider } from '@studio/common/lib/sqlite-integration';
import { getWpFilesPath } from 'cli/lib/dependency-management/paths';

const SQLITE_FILENAME = 'sqlite-database-integration';

class CliSqliteProvider extends SqliteIntegrationProvider {
	getSqliteDirname(): string {
		return SQLITE_FILENAME;
	}

	protected getSqlitePluginSourcePath(): string {
		return path.join( getWpFilesPath(), SQLITE_FILENAME );
	}
}

const provider = new CliSqliteProvider();

export function needsSqliteSetup( sitePath: string ) {
	return provider.needsSqliteSetup( sitePath );
}

export async function isSqliteIntegrationAvailable() {
	return provider.isSqliteIntegrationAvailable();
}

export async function keepSqliteIntegrationUpdated( sitePath: string ) {
	return provider.keepSqliteIntegrationUpdated( sitePath );
}

export async function isSqliteIntegrationInstalled( sitePath: string ) {
	return provider.isSqliteInstalled( sitePath );
}

/**
 * Installs the SQLite integration for imported (reprint-pulled) sites when it's
 * missing. Pulls and `studio site start` install it through
 * keepSqliteIntegrationUpdated, but a site pulled by an older Studio and not
 * started since can still run on runtime.php alone, with no drop-in or mu-plugin in
 * wp-content. Tools that need the integration there (e.g. `wp sqlite export`)
 * call this first. No-op for regular sites.
 */
export async function ensureSqliteIntegrationForImportedSite( site: {
	path: string;
	runtimeBlueprintPath?: string;
} ) {
	if ( site.runtimeBlueprintPath && ! ( await provider.isSqliteInstalled( site.path ) ) ) {
		await provider.installSqliteIntegration( site.path );
	}
}
