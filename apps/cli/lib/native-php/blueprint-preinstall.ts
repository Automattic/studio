import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { extractZip } from '@studio/common/lib/extract-zip';
import {
	getWpOrgPackageZip,
	pruneWpOrgPackages,
	WPORG_SLUG_PATTERN,
	type WpOrgPackageKind,
	type WpOrgPackageOptions,
} from 'cli/lib/dependency-management/wporg-packages';

/**
 * blueprints.phar installs each WordPress.org plugin and theme on its own: it downloads the zip,
 * then starts a PHP process that loads WordPress to unpack it. For a Blueprint with many plugins
 * that is most of the time a site takes to create.
 *
 * Studio installs them itself instead: all at once, from zips it keeps between site creations,
 * and while WordPress is being installed. The Blueprint the runner gets only activates them, in
 * the order the original installed them. Anything Studio could not install stays in the Blueprint
 * for the runner, which then reports the failure as before.
 */

type BlueprintContents = Record< string, unknown >;
type PackageRef = { kind: WpOrgPackageKind; slug: string };
// The folder each package was unpacked to in `wp-content/plugins` or `wp-content/themes`.
export type PreinstalledPackages = Map< string, string >;

const PACKAGE_FOLDER_PATTERN = /^[\w][\w.-]*$/;
const RENAME_ATTEMPTS = 3;

function isRecord( value: unknown ): value is Record< string, unknown > {
	return !! value && typeof value === 'object' && ! Array.isArray( value );
}

function packageKey( { kind, slug }: PackageRef ): string {
	return `${ kind }:${ slug }`;
}

function toPackageRef( resource: unknown, kind: WpOrgPackageKind ): PackageRef | undefined {
	if (
		isRecord( resource ) &&
		resource.resource === `wordpress.org/${ kind }s` &&
		typeof resource.slug === 'string' &&
		WPORG_SLUG_PATTERN.test( resource.slug )
	) {
		return { kind, slug: resource.slug };
	}
	return undefined;
}

// An entry of the top-level `plugins` shorthand: a slug, or a resource.
function shorthandPluginRef( entry: unknown ): PackageRef | undefined {
	if ( typeof entry === 'string' ) {
		return WPORG_SLUG_PATTERN.test( entry ) ? { kind: 'plugin', slug: entry } : undefined;
	}
	return toPackageRef( entry, 'plugin' );
}

// The package an `installPlugin` or `installTheme` step installs, when Studio can stand in for
// the step. Steps with options the runner handles in its own way are left to the runner.
function stepPackageRef( step: unknown ): PackageRef | undefined {
	if ( ! isRecord( step ) ) {
		return undefined;
	}
	const options = isRecord( step.options ) ? step.options : {};
	if ( options.targetFolderName !== undefined ) {
		return undefined;
	}
	if ( step.step === 'installPlugin' ) {
		return toPackageRef( step.pluginData ?? step.pluginZipFile, 'plugin' );
	}
	if ( step.step === 'installTheme' && ! options.importStarterContent ) {
		return toPackageRef( step.themeData ?? step.themeZipFile, 'theme' );
	}
	return undefined;
}

export function findWpOrgPackages( contents: BlueprintContents ): PackageRef[] {
	const refs = new Map< string, PackageRef >();
	const add = ( ref: PackageRef | undefined ) => ref && refs.set( packageKey( ref ), ref );
	if ( Array.isArray( contents.plugins ) ) {
		contents.plugins.forEach( ( entry ) => add( shorthandPluginRef( entry ) ) );
	}
	if ( Array.isArray( contents.steps ) ) {
		contents.steps.forEach( ( step ) => add( stepPackageRef( step ) ) );
	}
	return [ ...refs.values() ];
}

// What the runner does after it unpacks a plugin: activate the first plugin WordPress finds in
// the folder.
function activatePluginStep( folder: string ) {
	return {
		step: 'runPHP',
		code: `<?php
define( 'WP_ADMIN', true );
require_once getenv( 'WP_CORE_DIR' ) . '/wp-load.php';
require_once ABSPATH . 'wp-admin/includes/plugin.php';
$admins = get_users( array( 'role' => 'Administrator' ) );
if ( ! empty( $admins ) ) {
	wp_set_current_user( $admins[0]->ID );
}
$plugins = get_plugins( '/${ folder }' );
if ( empty( $plugins ) ) {
	fwrite( STDERR, "Could not find any plugin files in the installed folder: ${ folder }\\n" );
	exit( 1 );
}
reset( $plugins );
activate_plugin( '${ folder }/' . key( $plugins ) );
`,
	};
}

/**
 * Takes the packages Studio installed out of the Blueprint, leaving only their activation.
 * Mirrors the runner's defaults: a plugin is activated unless the step says otherwise, a theme
 * only when the step asks for it.
 */
export function applyPreinstalledPackages(
	contents: BlueprintContents,
	installed: PreinstalledPackages
): void {
	const folderOf = ( ref: PackageRef | undefined ) => ref && installed.get( packageKey( ref ) );
	const steps: unknown[] = Array.isArray( contents.steps ) ? contents.steps : [];

	const convertedSteps = steps.flatMap( ( step ) => {
		const ref = stepPackageRef( step );
		const folder = folderOf( ref );
		if ( ! ref || ! folder || ! isRecord( step ) ) {
			return [ step ];
		}
		const activate = isRecord( step.options ) ? step.options.activate : undefined;
		if ( ref.kind === 'plugin' ) {
			return activate === false ? [] : [ activatePluginStep( folder ) ];
		}
		return activate === true ? [ { step: 'activateTheme', themeFolderName: folder } ] : [];
	} );

	// The shorthand's plugins are installed before the steps run, in the order listed. They move
	// to the steps only all together, so that the order they are activated in never changes.
	const shorthand: unknown[] = Array.isArray( contents.plugins ) ? contents.plugins : [];
	const shorthandFolders = shorthand.map( ( entry ) => folderOf( shorthandPluginRef( entry ) ) );
	if ( shorthand.length > 0 && shorthandFolders.every( ( folder ) => folder !== undefined ) ) {
		delete contents.plugins;
		convertedSteps.unshift(
			...shorthandFolders.map( ( folder ) => activatePluginStep( folder as string ) )
		);
	}

	if ( convertedSteps.length > 0 || Array.isArray( contents.steps ) ) {
		contents.steps = convertedSteps;
	}
}

async function renameIntoPlace( source: string, target: string ): Promise< void > {
	for ( let attempt = 1; ; attempt++ ) {
		try {
			await fs.promises.rm( target, { recursive: true, force: true } );
			await fs.promises.rename( source, target );
			return;
		} catch ( error ) {
			if ( attempt === RENAME_ATTEMPTS ) {
				throw error;
			}
			// Antivirus scanners on Windows briefly hold freshly written files.
			await new Promise( ( resolve ) => setTimeout( resolve, attempt * 200 ) );
		}
	}
}

// Unpacks a package the way WordPress does, replacing a copy the site already has. Returns the
// name of its folder, which is the one the zip holds.
async function installPackage(
	sitePath: string,
	ref: PackageRef,
	options: WpOrgPackageOptions
): Promise< string > {
	const zipPath = await getWpOrgPackageZip( ref.kind, ref.slug, options );
	options.signal?.throwIfAborted();

	const parent = path.join( sitePath, 'wp-content', `${ ref.kind }s` );
	const staging = path.join( parent, `.studio-${ ref.slug }-${ crypto.randomUUID() }` );
	try {
		await extractZip( zipPath, staging );
		options.signal?.throwIfAborted();
		const folders = ( await fs.promises.readdir( staging, { withFileTypes: true } ) ).filter(
			( entry ) => entry.name !== '__MACOSX'
		);
		const [ folder ] = folders;
		if (
			folders.length !== 1 ||
			! folder.isDirectory() ||
			! PACKAGE_FOLDER_PATTERN.test( folder.name )
		) {
			throw new Error( `Unexpected contents in the ${ ref.kind } zip of ${ ref.slug }` );
		}
		await renameIntoPlace( path.join( staging, folder.name ), path.join( parent, folder.name ) );
		return folder.name;
	} finally {
		await fs.promises.rm( staging, { recursive: true, force: true } ).catch( () => {} );
	}
}

type PreinstallOptions = WpOrgPackageOptions & {
	onError?: ( ref: PackageRef, error: unknown ) => void;
};

/** Installs the Blueprint's WordPress.org packages into the site. Never throws. */
export async function preinstallWpOrgPackages(
	sitePath: string,
	contents: BlueprintContents,
	{ onError, ...options }: PreinstallOptions = {}
): Promise< PreinstalledPackages > {
	const installed: PreinstalledPackages = new Map();
	const refs = findWpOrgPackages( contents );
	if ( refs.length === 0 ) {
		return installed;
	}
	void pruneWpOrgPackages( options.cacheDirectory );
	await Promise.all(
		refs.map( async ( ref ) => {
			try {
				installed.set( packageKey( ref ), await installPackage( sitePath, ref, options ) );
			} catch ( error ) {
				if ( ! options.signal?.aborted ) {
					onError?.( ref, error );
				}
			}
		} )
	);
	return installed;
}

/**
 * Installs the Blueprint's WordPress.org packages while `run` sets WordPress up, then takes them
 * out of the Blueprint. When `run` fails, it waits for the installs to stop, so that the caller
 * can remove the site's folder.
 */
export async function whilePreinstallingWpOrgPackages< T >(
	sitePath: string,
	contents: BlueprintContents | undefined,
	options: PreinstallOptions,
	run: () => Promise< T >
): Promise< T > {
	if ( ! contents ) {
		return run();
	}
	const abortController = new AbortController();
	const signal = options.signal
		? AbortSignal.any( [ options.signal, abortController.signal ] )
		: abortController.signal;
	const preinstall = preinstallWpOrgPackages( sitePath, contents, { ...options, signal } );
	let result: T;
	try {
		result = await run();
	} catch ( error ) {
		abortController.abort();
		await preinstall;
		throw error;
	}
	const installed = await preinstall;
	if ( ! signal.aborted ) {
		applyPreinstalledPackages( contents, installed );
	}
	return result;
}
