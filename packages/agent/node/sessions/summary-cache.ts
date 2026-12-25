import { randomUUID } from 'node:crypto';
import { readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { readNonEmptyLines } from './read-lines';
import type { AiSessionSummary } from '@studio/agent/protocol/sessions/types';

async function fingerprint( filePath: string ): Promise< string > {
	const { ino, size, mtimeNs, ctimeNs } = await stat( filePath, { bigint: true } );
	return `${ ino }:${ size }:${ mtimeNs }:${ ctimeNs }`;
}

// A metadata write must never target another chat on the strength of a cached id.
async function matchesTranscript( summary: AiSessionSummary, before: string ): Promise< boolean > {
	const text = [
		summary.firstPrompt,
		summary.assistantReplyPreview,
		summary.selectedSiteName,
		summary.selectedRemoteSiteId,
	];
	if (
		! Number.isSafeInteger( summary.eventCount ) ||
		summary.eventCount < 0 ||
		text.some( ( value ) => value !== undefined && typeof value !== 'string' ) ||
		( summary.endReason !== undefined &&
			summary.endReason !== 'error' &&
			summary.endReason !== 'stopped' )
	) {
		return false;
	}

	for await ( const line of readNonEmptyLines( summary.filePath ) ) {
		const header = JSON.parse( line );
		return (
			header?.type === 'session' &&
			header.id === summary.id &&
			header.timestamp === summary.createdAt &&
			( await fingerprint( summary.filePath ) ) === before
		);
	}
	return false;
}

export async function readCachedSessionSummary(
	filePath: string,
	readSummary: ( filePath: string ) => Promise< AiSessionSummary | undefined >,
	{ verifyTranscript = false } = {}
): Promise< AiSessionSummary | undefined > {
	const cachePath = filePath.replace( /\.jsonl$/, '.studio-summary-v1.json' );
	const before = await fingerprint( filePath );
	try {
		const cached = JSON.parse( await readFile( cachePath, 'utf8' ) );
		if (
			cached.fingerprint === before &&
			cached.summary?.filePath === filePath &&
			typeof cached.summary.id === 'string' &&
			typeof cached.summary.createdAt === 'string' &&
			typeof cached.summary.updatedAt === 'string' &&
			( ! verifyTranscript || ( await matchesTranscript( cached.summary, before ) ) )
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
		if ( ( await fingerprint( filePath ) ) === before ) {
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
