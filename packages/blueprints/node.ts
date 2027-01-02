import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { __, sprintf } from '@wordpress/i18n';
import yauzl from 'yauzl';
import { fetchLibraryBlueprints, type LibraryBlueprint } from './library';
import { validateBlueprint, type Blueprint } from './validate';

export interface OpenedBlueprint extends AsyncDisposable {
	blueprint: Blueprint;
	// Its blueprint.json on disk, with bundled files beside it unless blueprintOnly is set.
	path: string;
}

export interface OpenBlueprintOptions {
	locale?: string;
	// Where downloaded bundles are kept between opens. Nothing is kept without it.
	cacheDirectory?: string;
	// A preview needs only blueprint.json. Other files are unpacked when the Blueprint runs.
	blueprintOnly?: boolean;
	// The most bytes it downloads, and the most it unpacks from a bundle. No limit without it.
	maxBytes?: number;
	// Stops the download, such as `AbortSignal.timeout()`.
	signal?: AbortSignal;
}

const CACHED_DOWNLOAD_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

// Library slugs have no path separator or extension, so a missing `site.json` still reports
// the missing file.
const SLUG_PATTERN = /^[\w-]+$/;

class MissingBlueprintError extends Error {}

/** A ZIP without a Blueprint can be a site backup. Invalid bundles still fail validation. */
export async function readBlueprintPreview( source: string ): Promise< Blueprint | null > {
	try {
		await using opened = await openBlueprint( source, { blueprintOnly: true } );
		return opened.blueprint;
	} catch ( error ) {
		if ( error instanceof MissingBlueprintError ) return null;
		throw error;
	}
}

/**
 * Opens a Blueprint from a URL, a .json file, a folder holding a blueprint.json, a .zip bundle,
 * a Library slug, or a Library entry, and checks it. Anything it unpacks is removed when the
 * result is disposed, so open it with `await using`.
 */
export async function openBlueprint(
	source: string | LibraryBlueprint,
	options: OpenBlueprintOptions = {}
): Promise< OpenedBlueprint > {
	if ( typeof source !== 'string' ) {
		return openLibraryBlueprint( source, options );
	}
	if ( /^https?:\/\//i.test( source ) ) {
		return openUrl( source, options );
	}

	const filePath = path.resolve( source );
	if ( fs.existsSync( filePath ) ) {
		return openPath( filePath, options.blueprintOnly );
	}
	if ( ! SLUG_PATTERN.test( source ) ) {
		throw new Error( sprintf( __( 'Blueprint file not found: %s' ), filePath ) );
	}
	const entry = ( await fetchLibraryBlueprints( { locale: options.locale } ) ).find(
		( bp ) => bp.slug === source
	);
	if ( ! entry ) {
		throw new Error(
			sprintf(
				/* translators: %s: the value given as a Blueprint */
				__( '"%s" is not a Blueprint file, URL or Library slug.' ),
				source
			)
		);
	}
	return openLibraryBlueprint( entry, options );
}

async function openLibraryBlueprint(
	entry: LibraryBlueprint,
	options: OpenBlueprintOptions
): Promise< OpenedBlueprint > {
	if ( entry.bundleUrl ) {
		return openUrl( entry.bundleUrl, options );
	}
	return inTempDir( async ( tempDir ) => {
		const filePath = path.join( tempDir, 'blueprint.json' );
		await fs.promises.writeFile( filePath, JSON.stringify( entry.blueprint ) );
		return { blueprint: await validateBlueprint( entry.blueprint ), path: filePath };
	} );
}

// A download the server names, as the Blueprint Library does for its bundles
// (`apparel-v0.1.6-….zip`), is kept under that name and its size, so the same release of a
// bundle is downloaded once. Not every name has a version in it, which is what the size is for.
function getCachedDownloadPath(
	cacheDirectory: string | undefined,
	url: string,
	headers: Headers
): string | undefined {
	const filename = headers
		.get( 'content-disposition' )
		?.match( /filename="?([\w][\w.-]*)"?/i )?.[ 1 ];
	const size = Number( headers.get( 'content-length' ) );
	if ( ! cacheDirectory || ! filename || ! Number.isInteger( size ) || size <= 0 ) {
		return undefined;
	}
	const urlHash = crypto.createHash( 'sha256' ).update( url ).digest( 'hex' ).slice( 0, 16 );
	return path.join( cacheDirectory, urlHash, `${ size }-${ filename }` );
}

// Keeps one release per URL, and drops the downloads nothing has opened for a month.
async function saveCachedDownload( cachePath: string, contents: Buffer ): Promise< void > {
	const directory = path.dirname( cachePath );
	await fs.promises.rm( directory, { recursive: true, force: true } );
	await fs.promises.mkdir( directory, { recursive: true } );
	const partialPath = `${ cachePath }.partial-${ process.pid }`;
	await fs.promises.writeFile( partialPath, contents );
	await fs.promises.rename( partialPath, cachePath );

	const root = path.dirname( directory );
	for ( const name of await fs.promises.readdir( root ) ) {
		const stats = await fs.promises.stat( path.join( root, name ) ).catch( () => undefined );
		if ( stats && Date.now() - stats.mtimeMs > CACHED_DOWNLOAD_MAX_AGE_MS ) {
			await fs.promises.rm( path.join( root, name ), { recursive: true, force: true } );
		}
	}
}

function tooLarge( maxBytes: number ): Error {
	return new Error(
		sprintf(
			/* translators: %d: a size in megabytes */
			__( 'This Blueprint is larger than %d MB.' ),
			Math.round( maxBytes / 1024 / 1024 )
		)
	);
}

async function readBody( response: Response, maxBytes: number ): Promise< Buffer > {
	const chunks: Uint8Array[] = [];
	let size = 0;
	for await ( const chunk of response.body ?? [] ) {
		size += chunk.length;
		if ( size > maxBytes ) throw tooLarge( maxBytes );
		chunks.push( chunk );
	}
	return Buffer.concat( chunks );
}

async function fetchUrl(
	url: string,
	{ cacheDirectory, maxBytes = Infinity, signal }: OpenBlueprintOptions
): Promise< Buffer > {
	const response = await fetch( url, { signal } );
	if ( ! response.ok ) {
		throw new Error( sprintf( __( 'Failed to fetch Blueprint: HTTP %d' ), response.status ) );
	}
	const cachePath = getCachedDownloadPath( cacheDirectory, url, response.headers );
	if ( ! cachePath ) {
		return readBody( response, maxBytes );
	}
	try {
		const cached = await fs.promises.readFile( cachePath );
		await response.body?.cancel();
		const now = new Date();
		await fs.promises.utimes( path.dirname( cachePath ), now, now ).catch( () => {} );
		return cached;
	} catch {
		// Not downloaded yet.
	}
	const contents = await readBody( response, maxBytes );
	// The cache only saves time, so a failure to write it never fails the open.
	await saveCachedDownload( cachePath, contents ).catch( () => {} );
	return contents;
}

async function openUrl( url: string, options: OpenBlueprintOptions ): Promise< OpenedBlueprint > {
	const contents = await fetchUrl( url, options );
	if ( isZip( contents ) ) {
		return openZip( contents, options.blueprintOnly, options.maxBytes );
	}
	return inTempDir( async ( tempDir ) => {
		const filePath = path.join( tempDir, 'blueprint.json' );
		await fs.promises.writeFile( filePath, contents );
		return { blueprint: await parseBlueprint( contents.toString( 'utf8' ) ), path: filePath };
	} );
}

async function openPath( filePath: string, blueprintOnly?: boolean ): Promise< OpenedBlueprint > {
	if ( ( await fs.promises.stat( filePath ) ).isDirectory() ) {
		return openFile( path.join( filePath, 'blueprint.json' ) );
	}
	// This may be a multi-gigabyte site backup. Only read the signature before opening it by path.
	await using file = await fs.promises.open( filePath, 'r' );
	const signature = Buffer.alloc( 2 );
	await file.read( signature, 0, signature.length, 0 );
	if ( isZip( signature ) || path.extname( filePath ).toLowerCase() === '.zip' ) {
		return openZip( filePath, blueprintOnly );
	}
	return {
		blueprint: await parseBlueprint( await file.readFile( 'utf8' ) ),
		path: filePath,
		...noCleanup,
	};
}

async function openFile( filePath: string ): Promise< OpenedBlueprint > {
	const contents = await fs.promises.readFile( filePath, 'utf8' );
	return { blueprint: await parseBlueprint( contents ), path: filePath, ...noCleanup };
}

function openZip(
	source: string | Buffer,
	blueprintOnly = false,
	maxBytes = Infinity
): Promise< OpenedBlueprint > {
	return inTempDir( async ( tempDir ) => {
		await extractZip( source, tempDir, blueprintOnly, maxBytes ).catch( () => {
			throw new Error( __( 'This ZIP could not be read. Check that it is a valid zip file.' ) );
		} );
		const opened = await openFile( await findBlueprintInBundle( tempDir ) );
		return { blueprint: opened.blueprint, path: opened.path };
	} );
}

// Every zip starts with a `PK` record signature, which no JSON document can.
function isZip( contents: Buffer ): boolean {
	return contents.subarray( 0, 2 ).toString( 'latin1' ) === 'PK';
}

async function parseBlueprint( contents: string ): Promise< Blueprint > {
	let data: unknown;
	try {
		data = JSON.parse( contents );
	} catch {
		throw new Error(
			__(
				'This Blueprint JSON file could not be read. Check that it contains valid JSON and try again.'
			)
		);
	}
	return validateBlueprint( data );
}

const noCleanup = { [ Symbol.asyncDispose ]: async () => {} };

async function inTempDir(
	open: ( tempDir: string ) => Promise< Omit< OpenedBlueprint, typeof Symbol.asyncDispose > >
): Promise< OpenedBlueprint > {
	const tempDir = await fs.promises.mkdtemp( path.join( os.tmpdir(), 'studio-blueprint-' ) );
	const remove = () => fs.promises.rm( tempDir, { recursive: true, force: true } );
	try {
		return { ...( await open( tempDir ) ), [ Symbol.asyncDispose ]: remove };
	} catch ( error ) {
		await remove();
		throw error;
	}
}

// A bundle holds its blueprint.json at the root or inside one enclosing folder.
async function findBlueprintInBundle( directory: string ): Promise< string > {
	const candidates = [
		'blueprint.json',
		...( await fs.promises.readdir( directory, { withFileTypes: true } ) )
			.filter( ( entry ) => entry.isDirectory() && entry.name !== '__MACOSX' )
			.map( ( entry ) => path.join( entry.name, 'blueprint.json' ) ),
	].filter( ( candidate ) => fs.existsSync( path.join( directory, candidate ) ) );

	if ( candidates[ 0 ] === 'blueprint.json' ) {
		return path.join( directory, 'blueprint.json' );
	}
	if ( candidates.length > 1 ) {
		throw new Error( 'Multiple Blueprints found in the ZIP. Include only one Blueprint bundle.' );
	}
	if ( candidates.length === 0 ) {
		throw new MissingBlueprintError(
			'No blueprint.json found in the ZIP. Place it at the root or inside one enclosing folder.'
		);
	}
	return path.join( directory, candidates[ 0 ] );
}

function isBlueprintEntry( fileName: string ): boolean {
	const name = path.posix.normalize( fileName );
	// Let findBlueprintInBundle apply the volume's case rules, just as it does on creation.
	return ! name.startsWith( '__MACOSX/' ) && /^(?:[^/]+\/)?blueprint\.json$/i.test( name );
}

// yauzl 3.3 added this metadata check. @types/yauzl still describes v2.
interface ZipEntry extends yauzl.Entry {
	canDecodeFileData(): boolean;
}

// yauzl rejects entries with absolute paths or `..` segments, so nothing lands outside `directory`.
async function extractZip(
	source: string | Buffer,
	directory: string,
	blueprintOnly: boolean,
	maxBytes: number
): Promise< void > {
	const options = { lazyEntries: true };
	const zip =
		typeof source === 'string'
			? await promisify< string, yauzl.Options, yauzl.ZipFile >( yauzl.open )( source, options )
			: await promisify< Buffer, yauzl.Options, yauzl.ZipFile >( yauzl.fromBuffer )(
					source,
					options
			  );
	const openReadStream = promisify( zip.openReadStream.bind( zip ) );
	let unpacked = 0;
	await new Promise< void >( ( resolve, reject ) => {
		zip.on( 'error', reject );
		zip.on( 'end', resolve );
		zip.on( 'entry', ( entry: ZipEntry ) => {
			if ( entry.fileName.endsWith( '/' ) ) {
				zip.readEntry();
				return;
			}
			if ( ! entry.canDecodeFileData() ) {
				reject( new Error( 'Unsupported ZIP entry encoding' ) );
				return;
			}
			if ( blueprintOnly && ! isBlueprintEntry( entry.fileName ) ) {
				zip.readEntry();
				return;
			}
			// yauzl checks that each entry's data matches the size it declares.
			unpacked += entry.uncompressedSize;
			if ( unpacked > maxBytes ) {
				reject( tooLarge( maxBytes ) );
				return;
			}
			const target = path.join( directory, entry.fileName );
			fs.promises
				.mkdir( path.dirname( target ), { recursive: true } )
				.then( () => openReadStream( entry ) )
				.then( ( stream ) => pipeline( stream, fs.createWriteStream( target ) ) )
				.then( () => zip.readEntry(), reject );
		} );
		zip.readEntry();
	} ).finally( () => zip.close() );
}
