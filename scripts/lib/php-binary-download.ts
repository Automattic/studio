import fs from 'fs-extra';
import { downloadFile } from '../../packages/common/lib/download-file.ts';
import type { PhpBinaryDownloadInfo } from '../../packages/common/lib/php-binary-metadata.ts';
import {
	atomicWrite,
	cachePathFor,
	downloadCacheDir,
	forceDownload,
	pruneCache,
	readCachedDownload,
	sha256,
} from './download-cache.ts';

export async function downloadPhpBinary(
	{ url, sha, patchVersion, packageId }: PhpBinaryDownloadInfo,
	downloadPath: string,
	platformKey: string
) {
	let cachePath;
	let verifiedCache;
	if ( ! forceDownload() ) {
		try {
			const cacheDir = downloadCacheDir();
			await pruneCache( cacheDir );
			cachePath = cachePathFor( { url }, cacheDir );
			const cached = await readCachedDownload( cachePath );
			if ( cached ) {
				if ( sha256( cached ) === sha ) {
					verifiedCache = cached;
				} else {
					console.warn( '[php] SHA-256 mismatch; discarding the cached download' );
					await fs.rm( cachePath, { force: true } );
				}
			}
		} catch ( error ) {
			console.warn( `[php] Could not use the download cache: ${ error }` );
		}
	}
	if ( verifiedCache ) {
		await fs.writeFile( downloadPath, verifiedCache );
		console.log( '[php] Using cached download (SHA-256 verified)' );
		return;
	}

	console.log( `Downloading PHP ${ patchVersion } package ${ packageId } for ${ platformKey }…` );
	console.log( `  URL: ${ url }` );
	await downloadFile( url, downloadPath, ( downloaded, total ) => {
		const dl = ( downloaded / 1024 / 1024 ).toFixed( 1 );
		const tot = total ? ` / ${ ( total / 1024 / 1024 ).toFixed( 1 ) } MB` : '';
		process.stdout.write( `\r  ${ dl } MB${ tot }` );
	} );
	console.log( '\nDownload complete.' );

	console.log( 'Verifying SHA-256…' );
	const data = await fs.readFile( downloadPath );
	const actual = sha256( data );
	if ( actual !== sha ) {
		throw new Error( `SHA-256 mismatch:\n  expected ${ sha }\n  got      ${ actual }` );
	}
	console.log( '  Hash OK.' );

	if ( cachePath ) {
		try {
			await atomicWrite( cachePath, data );
		} catch ( error ) {
			console.warn( `[php] Could not write to the download cache: ${ error }` );
		}
	}
}
