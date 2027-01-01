import fs from 'node:fs';
import chalk from '@studio/common/lib/chalk';
import { readConfig, updateConfig } from '@studio/common/lib/config/store';
import { __, sprintf } from '@wordpress/i18n';
import semver from 'semver';
import { z } from 'zod';
import { renderBannerBox } from 'cli/lib/banner-box';
import type { Config } from '@studio/common/lib/config/schema';

const UPDATE_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000; // 24 hours
const FETCH_TIMEOUT_MS = 3000;
const NPM_REGISTRY_URL = 'https://registry.npmjs.org/wp-studio/latest';
const CHANGELOG_URL = 'https://wordpress.studio/docs/changelog/';

// Standalone (curl-installed) CLIs check the same wpcom endpoint the desktop app uses; the
// `product` param selects the Studio CLI builds. The server detects the channel from the
// version, compares, and replies 204 (already current) or 200 { version }.
const STUDIO_API_BASE = 'https://public-api.wordpress.com/wpcom/v2/studio-app';
const STUDIO_UPDATES_ENDPOINT = `${ STUDIO_API_BASE }/updates`;
const CLI_PRODUCT_SLUG = 'wordpress-com-studio-cli';
const STUDIO_INSTALL_BASE = 'https://wordpress.studio';

const NPM_UPDATE_COMMAND = 'npm update -g wp-studio';
const NPM_UNINSTALL_COMMAND = 'npm uninstall -g wp-studio';

type UpdateCheck = NonNullable< Config[ 'cli' ][ 'updateCheck' ] >;
type CliConfigUpdateCheckField = 'updateCheck' | 'standaloneUpdateCheck';
export type CliInstallKind = 'npm' | 'standalone' | 'embedded';

const versionSchema = z.object( { version: z.string() } );
const updatesEndpointResponseSchema = versionSchema.extend( {
	downloadUrl: z.string().optional(),
} );

export interface CliUpdate {
	latestVersion: string;
	updateCommand: string;
	downloadUrl?: string;
}

// A background update check must never crash the CLI, so any error means "no cached check".
async function readUpdateCheck( field: CliConfigUpdateCheckField ): Promise< UpdateCheck | null > {
	try {
		return ( await readConfig() ).cli[ field ] ?? null;
	} catch {
		return null;
	}
}

/**
 * Determines how this CLI was built, from the flags baked in by the matching vite config:
 * - `npm`: published to npm (`vite.config.npm.ts`).
 * - `standalone`: the curl-installed bundle (`vite.config.standalone.ts`).
 * - `embedded`: bundled in the desktop app, or a dev build — no update notifier.
 */
export function getCliInstallKind(): CliInstallKind {
	if ( __IS_PACKAGED_FOR_NPM__ ) {
		return 'npm';
	}
	if ( __IS_PACKAGED_FOR_STANDALONE__ ) {
		return 'standalone';
	}
	return 'embedded';
}

export function hasJsonOutput(): boolean {
	return process.argv.some(
		( arg, index ) =>
			arg === '--json' ||
			arg === '--format=json' ||
			( arg === '--format' && process.argv[ index + 1 ] === 'json' )
	);
}

/**
 * Checks for available updates and displays a banner at the top of output.
 *
 * Branches by install kind: npm builds check the npm registry; standalone (curl) installs
 * check the wpcom updates endpoint for the Studio CLI product. The banner is suppressed in
 * IPC mode, for JSON output, and for desktop-embedded/dev builds.
 */
export async function setupUpdateNotifier(
	currentVersion: string,
	installKind: CliInstallKind = getCliInstallKind()
): Promise< void > {
	if (
		Boolean( process.send ) ||
		hasJsonOutput() ||
		process.argv
			.slice( 2 )
			.some( ( arg ) =>
				[ 'mcp', 'update', 'uninstall', '--help', '-h', '--version', '-v' ].includes( arg )
			)
	) {
		return;
	}

	if ( installKind === 'npm' ) {
		// An npm install usually comes first on PATH, hiding the app's newer command.
		const desktopVersion = await getDesktopCliVersion();
		if ( isNewerVersion( desktopVersion, currentVersion ) ) {
			process.stderr.write( formatDesktopCliBanner( currentVersion, desktopVersion ) );
			return;
		}
	}

	const update = await getAvailableCliUpdate( currentVersion, installKind );
	if ( update ) {
		process.stderr.write(
			formatUpdateBanner( currentVersion, update.latestVersion, update.updateCommand )
		);
	}
}

export async function getAvailableCliUpdate(
	currentVersion: string,
	installKind: CliInstallKind = getCliInstallKind(),
	force = false
): Promise< CliUpdate | null > {
	if ( ! semver.valid( currentVersion ) || installKind === 'embedded' ) {
		return null;
	}
	return installKind === 'npm'
		? checkNpm( currentVersion, force )
		: checkStandalone( currentVersion, force );
}

async function fetchNpmLatestVersion(): Promise< string | null > {
	try {
		const response = await fetch( NPM_REGISTRY_URL, {
			signal: AbortSignal.timeout( FETCH_TIMEOUT_MS ),
			headers: { Accept: 'application/json' },
		} );

		if ( ! response.ok ) {
			return null;
		}

		const data = versionSchema.parse( await response.json() );
		return data.version;
	} catch {
		return null;
	}
}

// The version of the `studio` command the Desktop app installed, while the app is still there.
async function getDesktopCliVersion(): Promise< string | null > {
	try {
		const { desktopCli } = ( await readConfig() ).install;
		return desktopCli && fs.existsSync( desktopCli.launcherPath ) ? desktopCli.version : null;
	} catch {
		return null;
	}
}

async function checkNpm( currentVersion: string, force: boolean ): Promise< CliUpdate | null > {
	const updateCheck = await readUpdateCheck( 'updateCheck' );
	const now = Date.now();
	let latestVersion = updateCheck?.latestVersion ?? null;

	// Fetch and cache if stale or missing (up to FETCH_TIMEOUT_MS)
	if ( force || ! updateCheck || now - updateCheck.lastChecked >= UPDATE_CHECK_INTERVAL_MS ) {
		const version = await fetchNpmLatestVersion();
		if ( version ) {
			latestVersion = version;
			try {
				await updateConfig( ( { cli } ) => {
					cli.updateCheck = { lastChecked: now, latestVersion: version };
				} );
			} catch {
				// Non-critical, ignore write failures
			}
		}
	}

	if ( isNewerVersion( latestVersion, currentVersion ) ) {
		return { latestVersion, updateCommand: NPM_UPDATE_COMMAND };
	}
	return null;
}

function isNewerVersion( version: string | null, currentVersion: string ): version is string {
	return (
		!! version &&
		!! semver.valid( version ) &&
		!! semver.valid( currentVersion ) &&
		semver.gt( version, currentVersion )
	);
}

type StandaloneCheckResult =
	| { kind: 'update'; latestVersion: string; downloadUrl?: string }
	| { kind: 'current' }
	| { kind: 'error' };

async function fetchStandaloneUpdate( currentVersion: string ): Promise< StandaloneCheckResult > {
	try {
		const url = new URL( STUDIO_UPDATES_ENDPOINT );
		url.searchParams.set( 'product', CLI_PRODUCT_SLUG );
		url.searchParams.set( 'platform', process.platform );
		url.searchParams.set( 'studioArch', process.arch );
		url.searchParams.set( 'version', currentVersion );

		const response = await fetch( url, {
			signal: AbortSignal.timeout( FETCH_TIMEOUT_MS ),
			headers: { Accept: 'application/json' },
		} );

		// The endpoint replies 204 when the client is already on the latest build.
		if ( response.status === 204 ) {
			return { kind: 'current' };
		}
		if ( ! response.ok ) {
			return { kind: 'error' };
		}

		const data = updatesEndpointResponseSchema.parse( await response.json() );
		return { kind: 'update', latestVersion: data.version, downloadUrl: data.downloadUrl };
	} catch {
		return { kind: 'error' };
	}
}

async function checkStandalone(
	currentVersion: string,
	force: boolean
): Promise< CliUpdate | null > {
	const cached = await readUpdateCheck( 'standaloneUpdateCheck' );
	const now = Date.now();

	let latestVersion: string | null = null;
	let downloadUrl: string | undefined;

	// ~/.studio is shared across installs, so a cache left by a different channel (e.g. a
	// prior nightly) must not be trusted for this one — refetch on a channel mismatch.
	if (
		! force &&
		cached &&
		now - cached.lastChecked < UPDATE_CHECK_INTERVAL_MS &&
		channelForVersion( cached.latestVersion ) === channelForVersion( currentVersion )
	) {
		latestVersion = cached.latestVersion;
	} else {
		const result = await fetchStandaloneUpdate( currentVersion );
		if ( force && result.kind === 'error' ) {
			throw new Error(
				__( 'Could not check for WordPress Studio CLI updates. Please try again.' )
			);
		}

		if ( result.kind === 'update' ) {
			latestVersion = result.latestVersion;
			downloadUrl = result.downloadUrl;
		} else if ( result.kind === 'current' ) {
			// Treat the running version as latest so we stay quiet until the TTL elapses.
			latestVersion = currentVersion;
		}

		// Cache successful checks only; on error, retry on the next run.
		if ( result.kind !== 'error' ) {
			try {
				await updateConfig( ( { cli } ) => {
					cli.standaloneUpdateCheck = {
						lastChecked: now,
						latestVersion: latestVersion ?? currentVersion,
					};
				} );
			} catch {
				// Non-critical, ignore write failures
			}
		}
	}

	if (
		isNewerVersion( latestVersion, currentVersion ) &&
		isUpdateChannelCompatible( currentVersion, latestVersion )
	) {
		return {
			latestVersion,
			updateCommand: 'studio update',
			downloadUrl,
		};
	}
	return null;
}

type UpdateChannel = 'production' | 'beta' | 'nightly';

export function channelForVersion( version: string ): UpdateChannel {
	if ( /-dev\.|-dev\d/.test( version ) ) {
		return 'nightly';
	}
	if ( version.includes( '-beta' ) ) {
		return 'beta';
	}
	return 'production';
}

export function isUpdateChannelCompatible( currentVersion: string, nextVersion: string ): boolean {
	const currentChannel = channelForVersion( currentVersion );
	const nextChannel = channelForVersion( nextVersion );
	return (
		currentChannel === nextChannel || ( currentChannel === 'beta' && nextChannel === 'production' )
	);
}

/**
 * The OS-appropriate installer one-liner to update a standalone (curl-installed) CLI,
 * pinned to the running version's channel via STUDIO_CLI_VERSION. Production uses the
 * installer default (`latest`); nightly/beta use the matching CDN alias.
 *
 * The `beta` CDN alias is still pending (wpcom follow-up), but no beta CLI builds exist
 * yet, so the beta branch is currently unreachable in practice.
 */
export function standaloneUpdateCommand(
	currentVersion: string,
	platform: NodeJS.Platform = process.platform
): string {
	const channel = channelForVersion( currentVersion );
	const alias = channel === 'production' ? '' : channel;

	if ( platform === 'win32' ) {
		const prefix = alias ? `$env:STUDIO_CLI_VERSION='${ alias }'; ` : '';
		return `${ prefix }irm ${ STUDIO_INSTALL_BASE }/install.ps1 | iex`;
	}

	// The env var must sit on the `bash` side of the pipe. In `VAR=x curl … | bash`,
	// `VAR=x` scopes to curl only, so the piped bash runs install.sh without it and
	// falls back to `latest`. `curl … | VAR=x bash` is what actually pins the channel.
	const prefix = alias ? `STUDIO_CLI_VERSION=${ alias } ` : '';
	return `curl -fsSL ${ STUDIO_INSTALL_BASE }/install.sh | ${ prefix }bash`;
}

// How to update this CLI, for when the config file is newer than it.
export function getUpdateInstruction( currentVersion: string ): string {
	switch ( getCliInstallKind() ) {
		case 'npm':
			return sprintf( __( 'Update the Studio CLI with `%s`.' ), NPM_UPDATE_COMMAND );
		case 'standalone':
			return sprintf(
				__( 'Update the Studio CLI with `%s`.' ),
				standaloneUpdateCommand( currentVersion )
			);
		default:
			return __( 'Update WordPress Studio.' );
	}
}

function formatUpdateBanner(
	currentVersion: string,
	latestVersion: string,
	updateCommand: string
): string {
	const updateLine = sprintf(
		/* translators: 1: current version, 2: latest version */
		__( 'Update available: %1$s → %2$s' ),
		chalk.dim( currentVersion ),
		chalk.green( latestVersion )
	);

	const commandLine = sprintf(
		/* translators: %s is the command to run to update */
		__( 'Run %s to update' ),
		chalk.cyan( updateCommand )
	);

	const changelogLine = sprintf(
		/* translators: %s is the changelog URL */
		__( 'Changelog: %s' ),
		chalk.cyan( CHANGELOG_URL )
	);

	return renderBannerBox( [ '', updateLine, commandLine, '', changelogLine, '' ], chalk.yellow );
}

function formatDesktopCliBanner( currentVersion: string, desktopVersion: string ): string {
	const versionLine = sprintf(
		/* translators: 1: version of this CLI, 2: version of the CLI in the WordPress Studio app */
		__( 'WordPress Studio has a newer studio command: %1$s → %2$s' ),
		chalk.dim( currentVersion ),
		chalk.green( desktopVersion )
	);

	const commandLine = sprintf(
		/* translators: %s is the command that removes the npm copy of the CLI */
		__( 'Run %s to use it, so it updates with the app' ),
		chalk.cyan( NPM_UNINSTALL_COMMAND )
	);

	return renderBannerBox( [ '', versionLine, commandLine, '' ], chalk.yellow );
}
