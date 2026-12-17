import { createHash, randomUUID } from 'node:crypto';
import { findPackageJSON } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import {
	PHPMYADMIN_DOWNLOAD_URL,
	PHPMYADMIN_VERSION,
	getPhpMyAdminInstallSteps,
} from '@wp-playground/tools';
import fs from 'fs-extra';
import { z } from 'zod';
import { extractZip } from '../../packages/common/lib/extract-zip.ts';
import { fetch, sharedDispatcher, throwForHttpStatus, withRetry } from './with-retry.ts';
import { hashFile, listFiles, zipFiles } from './zip-files.ts';

const ROOT = path.join( import.meta.dirname, '../..' );
const WORDPRESS_VERSION_CHECK = 'https://api.wordpress.org/core/version-check/1.7/';
const WORDPRESS_FALLBACK_URL = 'https://wordpress.org/latest.zip';
const SQLITE_COMMAND_REPO = 'automattic/wp-cli-sqlite-command';
const SQLITE_COMMAND_FALLBACK_VERSION = 'v1.1.13';
const SQLITE_COMMAND_FALLBACK_URL = `https://github.com/Automattic/wp-cli-sqlite-command/releases/download/${ SQLITE_COMMAND_FALLBACK_VERSION }/wp-cli-sqlite-command-${ SQLITE_COMMAND_FALLBACK_VERSION }.zip`;
const WORDPRESS_VERSION = /^\d+(?:\.\d+)+$/;
const VERSION_FILE = 'latest/wordpress/wp-includes/version.php';
const LOOKUP_TIMEOUT_MS = 3000;
const MAX_CACHE_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const CACHE_FILENAME = /^[a-f0-9]{64}$/;
const ZIP_MAGIC = Buffer.from( [ 0x50, 0x4b, 0x03, 0x04 ] );
const LOCAL_PHP_FILES = {
	'config.inc.php': 'config.inc.php',
	'libraries/classes/Dbal/DbiMysqli.php': 'DbiMysqli.php',
	'config.header.inc.php': 'config.header.inc.php',
};

const wordpressOffersSchema = z.object( {
	offers: z.array(
		z.object( {
			response: z.string(),
			version: z.string().optional(),
			current: z.string().optional(),
		} )
	),
} );
const githubReleaseSchema = z.object( {
	tag_name: z.string(),
	assets: z.array( z.object( { browser_download_url: z.url() } ) ),
} );
const sourcesSchema = z.record( z.string(), z.object( { url: z.string(), key: z.string() } ) );
type Sources = z.infer< typeof sourcesSchema >;

const SQLITE_DATABASE_INTEGRATION_VERSION = 'v3.2.0';
const WP_CLI_VERSION = '3.0.1';
const WORDPRESS_IMPORTER_VERSION = '0.9.5';
const SIMPLY_STATIC_VERSION = '3.8.14';
const REPRINT_VERSION = 'v0.11.13';

type Artifact = {
	name: string;
	outputs: string[];
	url?: string;
	directory?: string;
	extract?: boolean;
	packages?: string[];
};

const ARTIFACTS: Artifact[] = [
	{
		name: 'wordpress',
		outputs: [ VERSION_FILE, 'latest/wordpress.zip' ],
		extract: true,
		packages: [ 'yauzl' ],
	},
	{
		name: 'sqlite',
		outputs: [ 'sqlite-database-integration/load.php' ],
		extract: true,
		url: `https://github.com/WordPress/sqlite-database-integration/releases/download/${ SQLITE_DATABASE_INTEGRATION_VERSION }/plugin-sqlite-database-integration.zip`,
		packages: [ 'yauzl' ],
	},
	{
		name: 'wp-cli',
		outputs: [ 'wp-cli/wp-cli.phar' ],
		url: `https://github.com/wp-cli/wp-cli/releases/download/v${ WP_CLI_VERSION }/wp-cli-${ WP_CLI_VERSION }.phar`,
	},
	{
		name: 'sqlite-command',
		outputs: [],
		directory: 'sqlite-command',
		extract: true,
		packages: [ 'yauzl' ],
	},
	{
		name: 'phpmyadmin',
		outputs: [ 'phpmyadmin.zip' ],
		extract: true,
		url: PHPMYADMIN_DOWNLOAD_URL,
		packages: [ '@wp-playground/tools', 'archiver', 'yauzl' ],
	},
	{
		name: 'wordpress-importer',
		outputs: [ 'wordpress-importer.zip' ],
		url: `https://downloads.wordpress.org/plugin/wordpress-importer.${ WORDPRESS_IMPORTER_VERSION }.zip`,
	},
	{
		name: 'simply-static',
		outputs: [ 'simply-static.zip' ],
		url: `https://downloads.wordpress.org/plugin/simply-static.${ SIMPLY_STATIC_VERSION }.zip`,
	},
	{
		name: 'reprint',
		outputs: [ 'reprint/reprint.phar' ],
		url: `https://github.com/WordPress/reprint/releases/download/${ REPRINT_VERSION }/reprint.phar`,
	},
];

type Options = {
	fetch?: typeof fetch;
	cacheDir?: string;
	outputDir?: string;
	phpPatchDir?: string;
	processingFiles?: string[];
	packageJsonPath?: ( name: string ) => string;
};

type Source = { url: string; wordpressVersion?: string; fallback?: boolean };

function sha256( value: string ): string {
	return createHash( 'sha256' ).update( value ).digest( 'hex' );
}

function defaultCacheDir(): string {
	const home = os.homedir();
	let base: string;
	switch ( process.platform ) {
		case 'darwin':
			base = path.join( home, 'Library', 'Caches' );
			break;
		case 'win32':
			base = process.env.LOCALAPPDATA || path.join( home, 'AppData', 'Local' );
			break;
		default:
			base = process.env.XDG_CACHE_HOME || path.join( home, '.cache' );
	}
	return path.join( base, 'wp-studio', 'downloads' );
}

function installedPackageJson( name: string ): string {
	const filename = findPackageJSON( name, import.meta.url );
	if ( ! filename ) {
		throw new Error( `Could not locate package.json for ${ name }` );
	}
	return filename;
}

async function request(
	fetcher: typeof fetch,
	url: string,
	options?: Parameters< typeof fetch >[ 1 ]
) {
	const response = await fetcher( url, { dispatcher: sharedDispatcher, ...options } );
	if ( ! response.ok ) {
		throwForHttpStatus( url, response.status, response.statusText );
	}
	return response;
}

async function lookupWordPress( fetcher: typeof fetch ): Promise< Source > {
	try {
		const response = await request( fetcher, WORDPRESS_VERSION_CHECK, {
			signal: AbortSignal.timeout( LOOKUP_TIMEOUT_MS ),
		} );
		const { offers } = wordpressOffersSchema.parse( await response.json() );
		const offer = offers.find( ( item ) => [ 'upgrade', 'latest' ].includes( item.response ) );
		const version = offer?.version ?? offer?.current;
		if ( ! version || ! WORDPRESS_VERSION.test( version ) ) {
			throw new Error( 'No valid WordPress version in version-check response' );
		}
		return { url: `https://wordpress.org/wordpress-${ version }.zip`, wordpressVersion: version };
	} catch ( error ) {
		console.warn( `[wordpress] ${ error }; trying latest.zip` );
		return { url: WORDPRESS_FALLBACK_URL, fallback: true };
	}
}

async function lookupSqliteCommand( fetcher: typeof fetch, hasOutput: boolean ): Promise< Source > {
	const headers: Record< string, string > = {
		Accept: 'application/vnd.github.v3+json',
		'User-Agent': 'wp-studio-cli',
	};
	if ( process.env.GITHUB_TOKEN ) {
		headers.Authorization = `token ${ process.env.GITHUB_TOKEN }`;
	}

	let release;
	try {
		const response = await request(
			fetcher,
			`https://api.github.com/repos/${ SQLITE_COMMAND_REPO }/releases/latest`,
			{
				headers,
				signal: AbortSignal.timeout( LOOKUP_TIMEOUT_MS ),
			}
		);
		release = githubReleaseSchema.parse( await response.json() );
	} catch ( error ) {
		if ( hasOutput ) {
			throw error;
		}
		console.warn( `[sqlite-command] ${ error }; using ${ SQLITE_COMMAND_FALLBACK_VERSION }` );
		return { url: SQLITE_COMMAND_FALLBACK_URL };
	}
	const asset = release.assets[ 0 ];
	if ( ! asset ) {
		throw new Error(
			`No asset found in latest wp-cli-sqlite-command release ${ release.tag_name }`
		);
	}
	return { url: asset.browser_download_url };
}

async function atomicWrite( filename: string, data: Buffer | string ) {
	const tmp = `${ filename }.${ randomUUID() }.tmp`;
	await fs.ensureDir( path.dirname( filename ) );
	try {
		await fs.writeFile( tmp, data );
		await fs.rename( tmp, filename );
	} finally {
		await fs.rm( tmp, { force: true } );
	}
}

async function statIfPresent( filename: string ) {
	try {
		return await fs.stat( filename );
	} catch ( error ) {
		if ( ! [ 'ENOENT', 'ENOTDIR' ].includes( ( error as NodeJS.ErrnoException ).code ?? '' ) ) {
			throw error;
		}
		return undefined;
	}
}

async function cacheEntries( dir: string ) {
	try {
		return await fs.readdir( dir, { withFileTypes: true } );
	} catch ( error ) {
		if ( ( error as NodeJS.ErrnoException ).code !== 'ENOENT' ) {
			throw error;
		}
		return [];
	}
}

async function pruneCache( cacheDir: string, wordpressVersion?: string ) {
	const cutoff = Date.now() - MAX_CACHE_AGE_MS;
	const entries = await cacheEntries( cacheDir );
	for ( const entry of entries ) {
		const filename = path.join( cacheDir, entry.name );
		const version = /^wordpress-(\d+(?:\.\d+)+)\.zip$/.exec( entry.name )?.[ 1 ];
		if ( version && entry.isDirectory() ) {
			if (
				wordpressVersion &&
				version.localeCompare( wordpressVersion, 'en', { numeric: true } ) < 0
			) {
				await fs.rm( filename, { recursive: true, force: true } );
			} else {
				await pruneCache( filename );
			}
		} else if ( entry.isFile() && CACHE_FILENAME.test( entry.name ) ) {
			const stat = await statIfPresent( filename );
			if ( stat && stat.mtimeMs < cutoff ) {
				await fs.rm( filename, { force: true } );
			}
		}
	}
}

// The filename is always a URL hash. Group WordPress archives by version so old releases can be
// pruned without any separate cache index.
function cachePathFor( source: Source, cacheDir: string ) {
	return path.join(
		cacheDir,
		source.wordpressVersion ? `wordpress-${ source.wordpressVersion }.zip` : '',
		sha256( source.url )
	);
}

async function getDownload(
	name: string,
	source: Source,
	fetcher: typeof fetch,
	cacheDir?: string
) {
	const cachePath = cacheDir && cachePathFor( source, cacheDir );
	if ( cachePath ) {
		try {
			const buffer = await fs.readFile( cachePath );
			const now = new Date();
			await fs.utimes( cachePath, now, now );
			console.log( `[${ name }] Using cached download` );
			return { buffer };
		} catch ( error ) {
			if ( ( error as NodeJS.ErrnoException ).code !== 'ENOENT' ) {
				throw error;
			}
		}
	}

	console.log( `[${ name }] Downloading ${ source.url } ...` );
	const buffer = await withRetry( name, async () => {
		const response = await request( fetcher, source.url );
		return Buffer.from( await response.arrayBuffer() );
	} );
	return { buffer, cachePath };
}

async function patchPhpMyAdmin( archive: string, staging: string, phpPatchDir: string ) {
	await extractZip( archive, staging );
	const root = path.join( staging, `phpMyAdmin-${ PHPMYADMIN_VERSION }-english` );
	for ( const step of await getPhpMyAdminInstallSteps() ) {
		if ( step.step === 'writeFile' && typeof step.data === 'string' ) {
			const relativePath = step.path.replace( '/tools/phpmyadmin/', '' );
			const localFile = LOCAL_PHP_FILES[ relativePath as keyof typeof LOCAL_PHP_FILES ];
			const contents = localFile
				? await fs.readFile( path.join( phpPatchDir, localFile ), 'utf8' )
				: step.data;
			await fs.outputFile( path.join( root, relativePath ), contents );
		}
	}
	await fs.copy(
		path.join( phpPatchDir, 'config.header.inc.php' ),
		path.join( root, 'config.header.inc.php' )
	);
	await zipFiles( path.join( staging, 'phpmyadmin.zip' ), root, listFiles( root ), 'phpmyadmin' );
}

async function hasKeyOutputs( artifact: Artifact, dir: string ) {
	for ( const output of artifact.outputs ) {
		if ( ! ( await statIfPresent( path.join( dir, output ) ) )?.isFile() ) {
			return false;
		}
	}
	return (
		! artifact.directory ||
		!! ( await statIfPresent( path.join( dir, artifact.directory ) ) )?.isDirectory()
	);
}

async function installArtifact(
	artifact: Artifact,
	buffer: Buffer,
	outputDir: string,
	phpPatchDir: string
) {
	const { name } = artifact;
	if ( ! artifact.extract ) {
		const output = artifact.outputs[ 0 ];
		const isZip = output.endsWith( '.zip' ) && buffer.subarray( 0, 4 ).equals( ZIP_MAGIC );
		const looksLikeHtml = /^\s*<(?:!doctype|html)/i.test( buffer.subarray( 0, 64 ).toString() );
		if ( ! buffer.length || looksLikeHtml || ( output.endsWith( '.zip' ) && ! isZip ) ) {
			throw new Error( `[${ name }] Download is not a valid ${ path.extname( output ) } file` );
		}
		await atomicWrite( path.join( outputDir, artifact.outputs[ 0 ] ), buffer );
		return;
	}
	await fs.ensureDir( outputDir );
	// Stage archives before replacing the installed files so a failed extraction keeps the old copy.
	const staging = await fs.mkdtemp( path.join( outputDir, `.${ name }-` ) );
	const archive = path.join( staging, 'download.zip' );
	let replacements: string[];
	try {
		await fs.writeFile( archive, buffer );
		switch ( name ) {
			case 'wordpress':
				await extractZip( archive, path.join( staging, 'latest' ) );
				await fs.rename( archive, path.join( staging, 'latest/wordpress.zip' ) );
				replacements = [ 'latest/wordpress', 'latest/wordpress.zip' ];
				break;
			case 'sqlite':
				await extractZip( archive, staging );
				await fs.rename(
					path.join( staging, 'plugin-sqlite-database-integration' ),
					path.join( staging, 'sqlite-database-integration' )
				);
				replacements = [ 'sqlite-database-integration' ];
				break;
			case 'sqlite-command':
				await extractZip( archive, path.join( staging, 'sqlite-command' ) );
				replacements = [ 'sqlite-command' ];
				break;
			case 'phpmyadmin':
				await patchPhpMyAdmin( archive, staging, phpPatchDir );
				replacements = [ 'phpmyadmin.zip' ];
				break;
			default:
				throw new Error( `Unknown archive: ${ name }` );
		}
		if ( ! ( await hasKeyOutputs( artifact, staging ) ) ) {
			throw new Error( `[${ name }] Archive is missing required output` );
		}
		for ( const replacement of replacements ) {
			await fs.move( path.join( staging, replacement ), path.join( outputDir, replacement ), {
				overwrite: true,
			} );
		}
	} finally {
		await fs.remove( staging );
	}
}

async function readManifest( filename: string ): Promise< { raw?: string; sources: Sources } > {
	try {
		const raw = await fs.readFile( filename, 'utf8' );
		return { raw, sources: sourcesSchema.safeParse( JSON.parse( raw )?.sources ).data ?? {} };
	} catch ( error ) {
		if ( error instanceof SyntaxError || ( error as NodeJS.ErrnoException ).code === 'ENOENT' ) {
			return { raw: undefined, sources: {} };
		}
		throw error;
	}
}

// A killed run can leave staging directories or temp files behind, and the CLI build copies
// everything in wp-files into the bundle.
async function removeInterruptedFiles( outputDir: string ) {
	const names = ARTIFACTS.map( ( { name } ) => name ).join( '|' );
	const leftover = new RegExp( `^\\.(?:${ names })-|\\.[0-9a-f-]{36}\\.tmp$` );
	const walk = async ( dir: string, depth: number ): Promise< void > => {
		for ( const entry of await cacheEntries( dir ) ) {
			const filename = path.join( dir, entry.name );
			if ( leftover.test( entry.name ) ) {
				await fs.rm( filename, { recursive: true, force: true } );
			} else if ( entry.isDirectory() && depth > 0 ) {
				await walk( filename, depth - 1 );
			}
		}
	};
	await walk( outputDir, 1 );
}

function keepExisting( name: string, error: unknown ) {
	console.warn( `[${ name }] ${ error }; keeping existing files` );
}

export async function downloadServerFiles( {
	fetch: fetcher = fetch,
	cacheDir = process.env.STUDIO_DOWNLOAD_CACHE_DIR || defaultCacheDir(),
	outputDir = path.join( ROOT, 'wp-files' ),
	phpPatchDir = path.join( ROOT, 'apps/cli/php' ),
	processingFiles = [
		path.join( ROOT, 'scripts/download-wp-server-files.ts' ),
		path.join( ROOT, 'packages/common/lib/extract-zip.ts' ),
		path.join( import.meta.dirname, 'zip-files.ts' ),
		import.meta.filename,
	],
	packageJsonPath = installedPackageJson,
}: Options = {} ) {
	const force = process.env.STUDIO_FORCE_DOWNLOAD === '1';
	const scriptHash = sha256( processingFiles.map( hashFile ).join( '' ) );
	const versions = new Map< string, string >();
	const manifestPath = path.join( outputDir, 'manifest.json' );
	const { raw, sources: previousSources } = await readManifest( manifestPath );
	const sources: Sources = { ...previousSources };
	if ( ! force ) {
		await pruneCache( cacheDir );
	}
	await removeInterruptedFiles( outputDir );

	const resolved = await Promise.all(
		ARTIFACTS.map( async ( artifact ) => {
			const hasOutput = await hasKeyOutputs( artifact, outputDir );
			let source: Source | undefined;
			try {
				if ( artifact.url ) {
					source = { url: artifact.url };
				} else if ( artifact.name === 'wordpress' ) {
					source = await lookupWordPress( fetcher );
				} else {
					source = await lookupSqliteCommand( fetcher, hasOutput );
				}
			} catch ( error ) {
				if ( ! hasOutput ) {
					throw error;
				}
				keepExisting( artifact.name, error );
			}
			return { artifact, hasOutput, source };
		} )
	);

	for ( const { artifact, hasOutput, source } of resolved ) {
		if ( ! source ) {
			continue;
		}
		const { name } = artifact;
		const inputs = [ scriptHash ];
		for ( const pkg of artifact.packages ?? [] ) {
			if ( ! versions.has( pkg ) ) {
				const { version } = z
					.object( { version: z.string() } )
					.parse( await fs.readJson( packageJsonPath( pkg ) ) );
				versions.set( pkg, version );
			}
			inputs.push( versions.get( pkg )! );
		}
		if ( name === 'phpmyadmin' ) {
			inputs.push(
				...Object.values( LOCAL_PHP_FILES ).map( ( file ) =>
					hashFile( path.join( phpPatchDir, file ) )
				)
			);
		}
		const key = sha256( JSON.stringify( inputs ) );
		const previous = previousSources[ name ];
		if (
			! force &&
			! source.fallback &&
			hasOutput &&
			previous?.url === source.url &&
			previous.key === key
		) {
			continue;
		}

		let download;
		let installed = source;
		try {
			download = await getDownload(
				name,
				source,
				fetcher,
				force || source.fallback ? undefined : cacheDir
			);
		} catch ( error ) {
			let failure = error;
			if ( source.wordpressVersion ) {
				// The version-check API can name a release before its versioned zip is reachable.
				console.warn( `[${ name }] ${ error }; trying latest.zip` );
				installed = { url: WORDPRESS_FALLBACK_URL, fallback: true };
				try {
					download = await getDownload( name, installed, fetcher );
				} catch ( fallbackError ) {
					failure = fallbackError;
				}
			}
			if ( ! download ) {
				if ( installed.fallback && hasOutput ) {
					keepExisting( name, failure );
					continue;
				}
				throw failure;
			}
		}
		try {
			await installArtifact( artifact, download.buffer, outputDir, phpPatchDir );
		} catch ( error ) {
			if ( download.cachePath || ! cacheDir || force || installed.fallback ) {
				throw error;
			}
			// A damaged cache entry would otherwise fail every install, so drop it and refetch once.
			console.warn( `[${ name }] ${ error }; discarding the cached download` );
			await fs.rm( cachePathFor( installed, cacheDir ), { force: true } );
			download = await getDownload( name, installed, fetcher, cacheDir );
			await installArtifact( artifact, download.buffer, outputDir, phpPatchDir );
		}
		if ( download.cachePath ) {
			await atomicWrite( download.cachePath, download.buffer );
			if ( installed.wordpressVersion ) {
				await pruneCache( cacheDir, installed.wordpressVersion );
			}
		}
		sources[ name ] = { url: installed.url, key };
	}

	for ( const name of [ 'phpmyadmin', 'wordpress-importer', 'simply-static' ] ) {
		await fs.remove( path.join( outputDir, name ) );
	}
	const versionFile = path.join( outputDir, VERSION_FILE );
	const wordpressVersion = ( await fs.readFile( versionFile, 'utf8' ) ).match(
		/\$wp_version\s*=\s*'([^']+)'/
	)?.[ 1 ];
	if ( ! wordpressVersion ) {
		throw new Error( `Could not read the WordPress version from ${ versionFile }` );
	}
	// The CLI still reads the two original fields to identify the bundled archives.
	const phpMyAdminHash = hashFile( path.join( outputDir, 'phpmyadmin.zip' ) ).slice( 0, 16 );
	const manifest =
		JSON.stringify( { wordpressVersion, phpMyAdminHash, sources }, null, '\t' ) + '\n';
	if ( manifest !== raw ) {
		await atomicWrite( manifestPath, manifest );
	}
}
