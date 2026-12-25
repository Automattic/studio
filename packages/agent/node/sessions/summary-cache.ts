import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import type { AiSessionSummary } from '@studio/agent/protocol/sessions/types';

export async function sessionFileFingerprint( filePath: string ): Promise< string > {
	const { ino, size, mtimeNs, ctimeNs } = await stat( filePath, { bigint: true } );
	return `${ ino }:${ size }:${ mtimeNs }:${ ctimeNs }`;
}

export async function readCachedSessionSummary(
	filePath: string,
	readSummary: ( filePath: string ) => Promise< AiSessionSummary | undefined >
): Promise< AiSessionSummary | undefined > {
	const cachePath = filePath.replace( /\.jsonl$/, '.studio-summary-v1.json' );
	const before = await sessionFileFingerprint( filePath );
	try {
		const cached = JSON.parse( await readFile( cachePath, 'utf8' ) );
		if (
			cached.fingerprint === before &&
			cached.summary?.filePath === filePath &&
			typeof cached.summary.id === 'string' &&
			typeof cached.summary.createdAt === 'string' &&
			typeof cached.summary.updatedAt === 'string'
		) {
			return cached.summary;
		}
	} catch {
		// The transcript is authoritative if its cache is missing or unreadable.
	}

	const summary = await readSummary( filePath );
	if ( ! summary ) return undefined;
	const temporaryPath = `${ cachePath }.${ randomUUID() }.tmp`;
	try {
		// An append, replacement or migration during the read leaves the result uncached.
		if ( ( await sessionFileFingerprint( filePath ) ) === before ) {
			await writeFile( temporaryPath, JSON.stringify( { fingerprint: before, summary } ), {
				mode: 0o600,
			} );
			await rename( temporaryPath, cachePath );
			// A concurrent delete may have swept the sidecars before the rename.
			await stat( filePath ).catch( async ( error: NodeJS.ErrnoException ) => {
				if ( error.code === 'ENOENT' ) await rm( cachePath, { force: true } );
			} );
		}
	} catch {
		await rm( temporaryPath, { force: true } ).catch( () => undefined );
	}
	return summary;
}
