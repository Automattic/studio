import fs from 'node:fs';
import path from 'node:path';
import { needsSqliteSetup } from 'cli/lib/sqlite-integration';
import { getFullyResolvedTmpDirPath } from './tmp-dir';
import type { ServerConfig } from 'cli/lib/types/wordpress-server-ipc';

export function isPhpMyAdminSupported( site: { path: string; runtimeBlueprintPath?: string } ) {
	// Reprint sites wire SQLite through runtime.php instead of the regular drop-in.
	return Boolean( site.runtimeBlueprintPath ) || needsSqliteSetup( site.path );
}

function phpStringLiteral( value: string ): string {
	return `'${ value.replace( /\\/g, '\\\\' ).replace( /'/g, "\\'" ) }'`;
}

let stagingDirectory: string | undefined;

function getStagingDirectory(): string {
	if ( ! stagingDirectory ) {
		stagingDirectory = fs.mkdtempSync(
			path.join( getFullyResolvedTmpDirPath(), 'studio-phpmyadmin-' )
		);
		const directory = stagingDirectory;
		process.once( 'exit', () => fs.rmSync( directory, { recursive: true, force: true } ) );
	}
	return stagingDirectory;
}

export function getNativePhpMyAdminWpEnvPath( config: Pick< ServerConfig, 'siteId' > ): string {
	const safeSiteId = config.siteId.replace( /[^a-zA-Z0-9._-]/g, '-' );
	return path.join( getStagingDirectory(), `site-${ safeSiteId }`, 'wp-env.php' );
}

export function getPhpMyAdminSessionPath( config: Pick< ServerConfig, 'siteId' > ): string {
	const safeSiteId = config.siteId.replace( /[^a-zA-Z0-9._-]/g, '-' );
	return path.join( getStagingDirectory(), `sessions-${ safeSiteId }` );
}

export async function writeNativePhpMyAdminWpEnv( config: ServerConfig ): Promise< string > {
	const wpEnvPath = getNativePhpMyAdminWpEnvPath( config );
	const sqliteDriverPath = path.join(
		config.sitePath,
		'wp-content',
		'mu-plugins',
		'sqlite-database-integration',
		'wp-includes',
		'database',
		'load.php'
	);
	const sqliteDatabasePath = path.join( config.sitePath, 'wp-content', 'database', '.ht.sqlite' );
	const wpEnvPhp = `<?php return array (
  'db' => array (
    'type' => 'sqlite',
    'path' => ${ phpStringLiteral( sqliteDatabasePath ) },
    'driver_path' => ${ phpStringLiteral( sqliteDriverPath ) },
  ),
);
`;

	await fs.promises.mkdir( path.dirname( wpEnvPath ), { recursive: true, mode: 0o700 } );
	await fs.promises.mkdir( getPhpMyAdminSessionPath( config ), { recursive: true, mode: 0o700 } );
	await fs.promises.writeFile( wpEnvPath, wpEnvPhp, { mode: 0o600 } );
	return wpEnvPath;
}
