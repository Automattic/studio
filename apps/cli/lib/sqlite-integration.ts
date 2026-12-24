import path from 'path';
import {
	SQLITE_PLUGIN_DIRNAME,
	SqliteIntegrationProvider,
} from '@studio/common/lib/sqlite-integration';
import { getWpFilesPath } from 'cli/lib/dependency-management/paths';

class CliSqliteProvider extends SqliteIntegrationProvider {
	getSqliteDirname(): string {
		return SQLITE_PLUGIN_DIRNAME;
	}

	protected getSqlitePluginSourcePath(): string {
		return path.join( getWpFilesPath(), SQLITE_PLUGIN_DIRNAME );
	}
}

const provider = new CliSqliteProvider();

export { needsSqliteSetup } from '@studio/common/lib/sqlite-integration';

export async function removeSqliteIntegration( sitePath: string ) {
	return provider.removeSqliteIntegration( sitePath );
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
