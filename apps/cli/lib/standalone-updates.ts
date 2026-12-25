import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { readConfig, updateConfig } from '@studio/common/lib/config/store';
import { downloadFile } from '@studio/common/lib/download-file';
import { isErrnoException } from '@studio/common/lib/is-errno-exception';
import { lockFileAsync, unlockFileAsync } from '@studio/common/lib/lockfile';
import { __ } from '@wordpress/i18n';
import { writeFile } from 'atomically';
import semver from 'semver';
import { x as extract } from 'tar';
import { confirm } from 'cli/lib/prompts';
import {
	channelForVersion,
	getAvailableCliUpdate,
	getCliInstallKind,
	hasJsonOutput,
	isUpdateChannelCompatible,
	type CliInstallKind,
} from 'cli/lib/update-notifier';

export const CLI_VERSIONS_DIRECTORY = 'cli-versions';
const execFileAsync = promisify( execFile );

export class CliUpdateInProgressError extends Error {
	constructor() {
		super(
			__( 'Another WordPress Studio CLI update is in progress. Try again when it finishes.' )
		);
		this.name = 'CliUpdateInProgressError';
	}
}

export function getStandaloneInstallDir(): string {
	const runtimeDirectory = path.dirname( path.dirname( process.execPath ) );
	const versionsDirectory = path.dirname( runtimeDirectory );
	const installDirectory = path.dirname( versionsDirectory );
	return path.basename( versionsDirectory ) === CLI_VERSIONS_DIRECTORY &&
		semver.valid( path.basename( runtimeDirectory ) ) &&
		fs.existsSync( path.join( installDirectory, 'cli', 'version' ) )
		? installDirectory
		: runtimeDirectory;
}

async function readActiveVersion( file: string ): Promise< string | null > {
	try {
		const version = ( await fs.promises.readFile( file, 'utf8' ) ).trim();
		return version.match( /^[0-9][0-9A-Za-z.+-]*$/ ) && semver.valid( version ) ? version : null;
	} catch {
		return null;
	}
}

function runtimePaths( directory: string ) {
	return {
		node: path.join( directory, 'bin', process.platform === 'win32' ? 'node.exe' : 'node' ),
		main: path.join( directory, 'cli', 'main.mjs' ),
	};
}

export async function setupStandaloneAutoUpdates(
	installKind: CliInstallKind = getCliInstallKind()
): Promise< void > {
	if (
		installKind !== 'standalone' ||
		process.send ||
		process.env.STUDIO_CLI_DISABLE_AUTO_UPDATES === '1' ||
		process.argv
			.slice( 2 )
			.some( ( arg ) =>
				[ 'update', 'uninstall', '--help', '-h', '--version', '-v' ].includes( arg )
			)
	) {
		return;
	}
	try {
		let enabled = ( await readConfig() ).cli.cliAutoUpdates;
		if (
			enabled === undefined &&
			process.stdin.isTTY &&
			process.stdout.isTTY &&
			process.stderr.isTTY &&
			! process.argv.slice( 2 ).includes( 'mcp' ) &&
			! hasJsonOutput()
		) {
			enabled = await confirm(
				{
					message: __(
						'Keep WordPress Studio CLI up to date automatically? Updates take effect on your next launch.'
					),
					default: true,
				},
				{ output: process.stderr }
			);
			await updateConfig( ( { cli } ) => {
				cli.cliAutoUpdates = enabled;
			} );
		}
		if ( ! enabled ) {
			return;
		}
		const child = spawn(
			process.execPath,
			[ path.join( import.meta.dirname, 'cli-updater.mjs' ) ],
			{
				detached: true,
				stdio: 'ignore',
				windowsHide: true,
			}
		);
		child.on( 'error', () => undefined );
		child.unref();
	} catch {
		// A failed prompt, config read or background launch must not break a command.
	}
}

export async function updateStandaloneCli(
	currentVersion: string,
	{ automatic = false }: { automatic?: boolean } = {}
): Promise< string | null > {
	if ( automatic ) {
		if (
			process.env.STUDIO_CLI_DISABLE_AUTO_UPDATES === '1' ||
			! ( await readConfig() ).cli.cliAutoUpdates ||
			! ( await getAvailableCliUpdate( currentVersion, 'standalone' ) )
		) {
			return null;
		}
	}
	const installDirectory = getStandaloneInstallDir();
	const installedVersion = (
		await fs.promises.readFile( path.join( installDirectory, 'cli', 'version' ), 'utf8' )
	).trim();
	if ( ! semver.valid( installedVersion ) ) {
		throw new Error( __( 'Invalid installed WordPress Studio CLI version.' ) );
	}
	if ( ! isUpdateChannelCompatible( installedVersion, currentVersion ) ) {
		return null;
	}
	const versionsDirectory = path.join( installDirectory, CLI_VERSIONS_DIRECTORY );
	// A manual reinstall changes this key, so an old update cannot replace the new install.
	const currentFile = path.join( versionsDirectory, `current-${ installedVersion }` );
	await fs.promises.mkdir( versionsDirectory, { recursive: true } );
	const lock = path.join( versionsDirectory, 'update.lock' );
	try {
		await lockFileAsync( lock, { wait: 0 } );
	} catch ( error ) {
		if ( isErrnoException( error ) && error.code === 'ELOCKED' ) {
			throw new CliUpdateInProgressError();
		}
		throw error;
	}
	let stagingDirectory: string | undefined;
	try {
		const update = await getAvailableCliUpdate( currentVersion, 'standalone', true );
		if ( ! update ) {
			return null;
		}
		const latestVersion = update.latestVersion;
		if ( ! latestVersion.match( /^[0-9][0-9A-Za-z.+-]*$/ ) || ! semver.valid( latestVersion ) ) {
			throw new Error(
				__( 'The update server returned an invalid WordPress Studio CLI version.' )
			);
		}
		if ( semver.lte( latestVersion, installedVersion ) ) return null;
		const active = await readActiveVersion( currentFile );
		if (
			active &&
			channelForVersion( active ) === channelForVersion( latestVersion ) &&
			semver.gte( active, latestVersion )
		) {
			const activeDirectory = path.join( versionsDirectory, active );
			if ( fs.existsSync( activeDirectory ) ) {
				await verifyRuntime( activeDirectory, active );
				return active;
			}
		}
		const url = new URL( update.downloadUrl ?? '' );
		if (
			url.origin !== 'https://appscdn.wordpress.com' ||
			! url.pathname.startsWith( '/downloads/wordpress-com-studio-cli/' )
		) {
			throw new Error(
				__( 'The update server returned an invalid WordPress Studio CLI download URL.' )
			);
		}
		const destination = path.join( versionsDirectory, latestVersion );
		if ( fs.existsSync( destination ) ) {
			await verifyRuntime( destination, latestVersion );
			await writeFile( currentFile, `${ latestVersion }\n` );
			return latestVersion;
		}
		stagingDirectory = await fs.promises.mkdtemp( path.join( versionsDirectory, '.download-' ) );
		const archive = path.join( stagingDirectory, 'studio.tgz' );
		await downloadFile( url.toString(), archive, undefined, undefined, {
			allowedOrigin: 'https://appscdn.wordpress.com',
		} );
		const extracted = path.join( stagingDirectory, 'extracted' );
		await fs.promises.mkdir( extracted );
		await extract( { file: archive, cwd: extracted, strict: true } );
		const runtime = runtimePaths( extracted );
		if ( process.platform !== 'win32' ) {
			await fs.promises.chmod( runtime.node, 0o755 );
		}
		await verifyRuntime( extracted, latestVersion );
		await fs.promises.rename( extracted, destination );
		await writeFile( currentFile, `${ latestVersion }\n` );
		return latestVersion;
	} finally {
		if ( stagingDirectory ) {
			await fs.promises.rm( stagingDirectory, { recursive: true, force: true } );
		}
		await unlockFileAsync( lock );
	}
}

async function verifyRuntime( directory: string, version: string ): Promise< void > {
	const runtime = runtimePaths( directory );
	const { stdout } = await execFileAsync( runtime.node, [ runtime.main, '--version' ], {
		timeout: 30_000,
		windowsHide: true,
	} );
	if ( stdout.trim() !== version ) {
		throw new Error(
			__( 'The downloaded WordPress Studio CLI version does not match the update.' )
		);
	}
}
