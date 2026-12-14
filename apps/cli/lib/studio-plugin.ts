import fs from 'fs';
import os from 'os';
import path from 'path';
import { requestStudioReferral } from '@studio/common/lib/studio-referral';
import { readTablePrefix } from 'cli/lib/active-themes';
import { getBundledStudioPluginPath } from 'cli/lib/dependency-management/paths';
import type { ArchiveEntry } from 'cli/lib/archive';

// WordPress Studio's plugin (`apps/cli/php/wp-studio`), which a preview carries for its bar.
// WordPress.com's preview import drops `mu-plugins`, so it is switched on, with the bar's links, in
// the archive's copy of the database.
const PLUGIN_FILE = 'wp-studio/wp-studio.php';
export const STUDIO_PLUGIN_ARCHIVE_FOLDER = 'wp-content/plugins/wp-studio/';
export const PREVIEW_COPY_ARCHIVE_PATH = `${ STUDIO_PLUGIN_ARCHIVE_FOLDER }preview/remix.zip`;
const DATABASE_ARCHIVE_PATH = 'wp-content/database/.ht.sqlite';
const LINKS_OPTION = 'wp_studio_preview';

const REFERRAL_TIMEOUT_MS = 5000;
// WordPress Remix's page for a site's copy, which takes it from the preview's own host.
const REMIX_SITE_URL = 'https://wordpress.studio/remix/site/';

export type PreviewLinks = { href: string; remixHref: string };

function withReferral( link: string, invite?: string ) {
	const url = new URL( link );
	url.searchParams.set( 'utm_source', 'preview-badge' );
	url.searchParams.set( 'utm_medium', 'referral' );
	url.searchParams.set( 'utm_campaign', 'build-one-like-this' );
	if ( invite ) url.searchParams.set( 'invite', invite );
	return url.href;
}

/** The builder's invite link, or nothing when WordPress.com doesn't answer quickly. */
async function fetchInviteUrl( accessToken: string ): Promise< string | undefined > {
	try {
		const referral = await requestStudioReferral(
			accessToken,
			AbortSignal.timeout( REFERRAL_TIMEOUT_MS )
		);
		return referral.inviteUrl;
	} catch {
		return undefined;
	}
}

/**
 * Where the preview bar's "Build one like this" leads: WordPress Remix's page for the preview's copy
 * when it carries one, else WordPress Studio's site, through the builder's invite link when
 * WordPress.com answers in time.
 */
export async function getPreviewLinks( accessToken: string ): Promise< PreviewLinks > {
	const inviteUrl = await fetchInviteUrl( accessToken );
	return {
		href: withReferral( inviteUrl ?? 'https://wordpress.studio/' ),
		remixHref: withReferral( REMIX_SITE_URL, inviteUrl?.match( /\/invite\/([^/?#]+)/ )?.[ 1 ] ),
	};
}

/**
 * WordPress Studio's plugin, the copy of the site the bar offers when there is one, and a copy of the
 * site's database with the plugin switched on, for a preview's archive. The database copy is removed
 * when the result is disposed.
 */
export async function prepareStudioPlugin(
	siteFolder: string,
	links: PreviewLinks,
	bundlePath?: string
): Promise< { files: ArchiveEntry[] } & AsyncDisposable > {
	const directory = await fs.promises.mkdtemp( path.join( os.tmpdir(), 'studio-preview-plugin-' ) );
	const database = path.join( directory, '.ht.sqlite' );
	const dispose = () => fs.promises.rm( directory, { recursive: true, force: true } );
	try {
		await copyDatabaseWithPlugin( siteFolder, database, {
			href: links.href,
			remix: bundlePath ? links.remixHref : '',
		} );
	} catch ( error ) {
		await dispose();
		throw error;
	}
	const pluginFolder = getBundledStudioPluginPath();
	const pluginFiles = ( await fs.promises.readdir( pluginFolder, { recursive: true } ) )
		.filter( ( file ) => fs.statSync( path.join( pluginFolder, file ) ).isFile() )
		.map( ( file ) => ( {
			name: STUDIO_PLUGIN_ARCHIVE_FOLDER + file.split( path.sep ).join( '/' ),
			sourcePath: path.join( pluginFolder, file ),
		} ) );
	return {
		files: [
			...pluginFiles,
			...( bundlePath ? [ { name: PREVIEW_COPY_ARCHIVE_PATH, sourcePath: bundlePath } ] : [] ),
			{ name: DATABASE_ARCHIVE_PATH, sourcePath: database },
		],
		[ Symbol.asyncDispose ]: dispose,
	};
}

function serializeStrings( values: string[] ) {
	return `a:${ values.length }:{${ values
		.map( ( value, index ) => `i:${ index };s:${ Buffer.byteLength( value ) }:"${ value }";` )
		.join( '' ) }}`;
}

// A consistent snapshot, since the site may be serving requests, with the plugin added to the
// plugins WordPress loads and the bar's links in its option.
async function copyDatabaseWithPlugin(
	siteFolder: string,
	destination: string,
	links: { href: string; remix: string }
) {
	const { DatabaseSync } = await import( 'node:sqlite' );
	const source = new DatabaseSync( path.join( siteFolder, DATABASE_ARCHIVE_PATH ), {
		readOnly: true,
		timeout: 5000,
	} );
	try {
		source.prepare( 'VACUUM INTO ?' ).run( destination );
	} finally {
		source.close();
	}
	const options = `${ readTablePrefix( siteFolder ) }options`;
	const copy = new DatabaseSync( destination );
	const setOption = ( name: string, value: string ) => {
		const exists = copy.prepare( `SELECT 1 FROM ${ options } WHERE option_name = ?` ).get( name );
		copy
			.prepare(
				exists
					? `UPDATE ${ options } SET option_value = ? WHERE option_name = ?`
					: `INSERT INTO ${ options } ( option_value, option_name, autoload ) VALUES ( ?, ?, 'yes' )`
			)
			.run( value, name );
	};
	try {
		copy.exec( 'PRAGMA journal_mode = DELETE' );
		const row = copy
			.prepare( `SELECT option_value FROM ${ options } WHERE option_name = 'active_plugins'` )
			.get() as { option_value: string } | undefined;
		const plugins = [ ...( row?.option_value ?? '' ).matchAll( /s:\d+:"(.*?)";/g ) ]
			.map( ( match ) => match[ 1 ] )
			.filter( ( plugin ) => plugin !== PLUGIN_FILE );
		setOption( 'active_plugins', serializeStrings( [ ...plugins, PLUGIN_FILE ] ) );
		setOption( LINKS_OPTION, JSON.stringify( links ) );
	} finally {
		copy.close();
	}
}
