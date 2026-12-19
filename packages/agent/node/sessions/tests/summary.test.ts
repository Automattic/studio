import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAiSession } from '@studio/agent/node/sessions/store';
import { readAiSessionSummaryFromEntries } from '@studio/agent/node/sessions/summary';
import { readCachedSessionSummary } from '../summary-cache';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';

describe( 'readAiSessionSummaryFromEntries', () => {
	let rootDirectory: string | undefined;

	afterEach( async () => {
		if ( rootDirectory ) {
			await fs.rm( rootDirectory, { recursive: true, force: true } );
			rootDirectory = undefined;
		}
	} );

	it( 'includes the latest assistant reply preview', async () => {
		rootDirectory = await fs.mkdtemp( path.join( os.tmpdir(), 'studio-session-summary-' ) );
		const filePath = path.join( rootDirectory, 'session.jsonl' );
		await fs.writeFile( filePath, '' );

		const summary = await readAiSessionSummaryFromEntries( filePath, [
			{ type: 'session', id: 'session-1', timestamp: '2026-05-12T17:00:00.000Z' },
			{
				type: 'custom',
				customType: 'studio.user_prompt',
				timestamp: '2026-05-12T17:01:00.000Z',
				data: { source: 'prompt', text: 'Create a landing page' },
			} as SessionEntry,
			{
				type: 'message',
				timestamp: '2026-05-12T17:02:00.000Z',
				message: {
					role: 'assistant',
					content: [ { type: 'text', text: 'First reply\nwith extra spacing.' } ],
				},
			} as SessionEntry,
			{
				type: 'message',
				timestamp: '2026-05-12T17:03:00.000Z',
				message: {
					role: 'assistant',
					content: [ { type: 'text', text: 'Latest reply with markdown **bold**.' } ],
				},
			} as SessionEntry,
		] );

		expect( summary?.assistantReplyPreview ).toBe( 'Latest reply with markdown **bold**.' );
	} );

	it( 'reuses a summary across reads and rebuilds it after edits or an unreadable cache', async () => {
		rootDirectory = await fs.mkdtemp( path.join( os.tmpdir(), 'studio-session-summary-' ) );
		const created = await createAiSession( rootDirectory );
		const cachePath = created.filePath.replace( /\.jsonl$/, '.studio-summary-v1.json' );
		const updated = { ...created, assistantReplyPreview: 'Updated text' };
		const readSummary = vi.fn().mockResolvedValueOnce( created ).mockResolvedValue( updated );

		await expect( readCachedSessionSummary( created.filePath, readSummary ) ).resolves.toEqual(
			created
		);
		await expect( readCachedSessionSummary( created.filePath, readSummary ) ).resolves.toEqual(
			created
		);
		expect( readSummary ).toHaveBeenCalledTimes( 1 );

		await fs.appendFile( created.filePath, '\n' );
		await expect( readCachedSessionSummary( created.filePath, readSummary ) ).resolves.toEqual(
			updated
		);
		expect( readSummary ).toHaveBeenCalledTimes( 2 );

		await fs.writeFile( cachePath, '{incomplete' );
		await expect( readCachedSessionSummary( created.filePath, readSummary ) ).resolves.toEqual(
			updated
		);
		expect( readSummary ).toHaveBeenCalledTimes( 3 );
	} );
} );
