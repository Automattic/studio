import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import * as sessionMetadata from '@studio/common/lib/session-metadata';
import { readSessionsMetadata, updateSessionMetadata } from '@studio/common/lib/session-metadata';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteAiSessionsForSite, holdAiSession } from '@studio/agent/node/sessions/manage';
import { setAiSessionSitePlacement } from '@studio/agent/node/sessions/placement';
import { createAiSession, listAiSessions } from '@studio/agent/node/sessions/store';

// Runs against a real temp directory: DEV_CONFIG_DIR points config.json and its lockfile at
// it, and session JSONLs live next to them.
describe( 'deleteAiSessionsForSite', () => {
	let tempDirectory: string;
	let sessionsRoot: string;

	beforeEach( async () => {
		tempDirectory = await fs.mkdtemp( path.join( os.tmpdir(), 'studio-delete-sessions-' ) );
		sessionsRoot = path.join( tempDirectory, 'sessions' );
		process.env.DEV_CONFIG_DIR = path.join( tempDirectory, 'config' );
	} );

	afterEach( async () => {
		vi.restoreAllMocks();
		delete process.env.DEV_CONFIG_DIR;
		await fs.rm( tempDirectory, { recursive: true, force: true } );
	} );

	const createPlacedSession = async ( siteId: string, sitePath: string ) => {
		const summary = await createAiSession( sessionsRoot, {
			site: { name: 'Site', path: sitePath },
		} );
		await setAiSessionSitePlacement( summary.id, { siteId, sitePath, siteName: 'Site' } );
		return summary;
	};

	it( 'finds the matching transcripts in one traversal and deletes them with their metadata', async () => {
		const byBoth = await createPlacedSession( 'site-1', '/sites/one' );
		const byPath = await createPlacedSession( 'other-id', '/sites/one' );
		const byId = await createPlacedSession( 'site-1', '/sites/moved' );
		const unrelated = await createPlacedSession( 'other-id', '/sites/other' );
		await updateSessionMetadata( byBoth.id, { archived: true } );
		await updateSessionMetadata( unrelated.id, { archived: true } );

		const readdir = vi.spyOn( fs, 'readdir' );
		const deleted = await deleteAiSessionsForSite( sessionsRoot, {
			id: 'site-1',
			path: '/sites/one',
		} );

		expect(
			readdir.mock.calls.filter( ( [ directory ] ) => directory === sessionsRoot )
		).toHaveLength( 1 );
		expect( deleted.sort() ).toEqual( [ byBoth.id, byPath.id, byId.id ].sort() );
		const remaining = await listAiSessions( sessionsRoot );
		expect( remaining.map( ( session ) => session.id ) ).toEqual( [ unrelated.id ] );
		await expect( readSessionsMetadata() ).resolves.toEqual( {
			[ unrelated.id ]: {
				archived: true,
				placement: expect.objectContaining( { siteId: 'other-id' } ),
			},
		} );
	} );

	it( 'finds renamed transcripts and leaves a mismatched header alone', async () => {
		const renamed = await createPlacedSession( 'site-1', '/sites/one' );
		const mismatched = await createPlacedSession( 'site-1', '/sites/one' );
		const unrelated = await createPlacedSession( 'site-2', '/sites/two' );
		const legacyPath = path.join( sessionsRoot, 'legacy.jsonl' );
		await fs.rename( renamed.filePath, legacyPath );
		await fs.copyFile( unrelated.filePath, mismatched.filePath );

		await deleteAiSessionsForSite( sessionsRoot, { id: 'site-1', path: '/sites/one' } );

		await expect( fs.access( legacyPath ) ).rejects.toMatchObject( { code: 'ENOENT' } );
		await expect( fs.readFile( mismatched.filePath ) ).resolves.toEqual(
			await fs.readFile( unrelated.filePath )
		);
	} );

	it( 'continues deleting other chats if a transcript cannot be removed', async () => {
		const failed = await createPlacedSession( 'site-1', '/sites/one' );
		const other = await createPlacedSession( 'site-1', '/sites/one' );
		vi.spyOn( fs, 'rm' ).mockRejectedValueOnce( new Error( 'Permission denied' ) );

		await deleteAiSessionsForSite( sessionsRoot, { id: 'site-1', path: '/sites/one' } );

		await expect( fs.access( failed.filePath ) ).resolves.toBeUndefined();
		await expect( fs.access( other.filePath ) ).rejects.toMatchObject( { code: 'ENOENT' } );
		await expect( readSessionsMetadata() ).resolves.toEqual( {} );
	} );

	it( 'does not follow a directory replaced by a link during deletion', async () => {
		const first = await createPlacedSession( 'site-1', '/sites/one' );
		const second = await createPlacedSession( 'site-1', '/sites/one' );
		const directory = path.dirname( second.filePath );
		const moved = path.join( tempDirectory, 'moved' );
		const remove = fs.rm;
		vi.spyOn( fs, 'rm' ).mockImplementationOnce( async ( file, options ) => {
			await remove( file, options );
			await fs.rename( directory, moved );
			await fs.symlink( moved, directory, 'junction' );
		} );

		await deleteAiSessionsForSite( sessionsRoot, { id: 'site-1', path: '/sites/one' } );

		await expect( fs.access( first.filePath ) ).rejects.toMatchObject( { code: 'ENOENT' } );
		await expect(
			fs.access( path.join( moved, path.basename( second.filePath ) ) )
		).resolves.toBeUndefined();
	} );

	it( 'leaves the session a turn is writing to until the turn releases it', async () => {
		const running = await createPlacedSession( 'site-1', '/sites/one' );
		const other = await createPlacedSession( 'site-1', '/sites/one' );
		const another = await createPlacedSession( 'site-1', '/sites/one' );
		const release = holdAiSession( running.id );

		await expect(
			deleteAiSessionsForSite( sessionsRoot, { id: 'site-1', path: '/sites/one' } )
		).resolves.toEqual( [ other.id, another.id ] );
		expect( ( await listAiSessions( sessionsRoot ) ).map( ( session ) => session.id ) ).toEqual( [
			running.id,
		] );

		await release();
		await expect( listAiSessions( sessionsRoot ) ).resolves.toEqual( [] );
		await expect( readSessionsMetadata() ).resolves.toEqual( {} );
	} );

	it( 'keeps a released session whose site was not deleted', async () => {
		const running = await createPlacedSession( 'site-1', '/sites/one' );

		await holdAiSession( running.id )();

		expect( ( await listAiSessions( sessionsRoot ) ).map( ( session ) => session.id ) ).toEqual( [
			running.id,
		] );
	} );

	it( 'drops the metadata even when the session file is already gone', async () => {
		await setAiSessionSitePlacement( 'ghost-session', {
			siteId: 'site-1',
			sitePath: '/sites/one',
			siteName: 'Site',
		} );
		await updateSessionMetadata( 'ghost-session', { archived: true } );

		const deleted = await deleteAiSessionsForSite( sessionsRoot, {
			id: 'site-1',
			path: '/sites/one',
		} );

		expect( deleted ).toEqual( [ 'ghost-session' ] );
		await expect( readSessionsMetadata() ).resolves.toEqual( {} );
	} );

	it( 'deletes the transcripts and reports a failed config update', async () => {
		await createPlacedSession( 'site-1', '/sites/one' );
		const deleteSessionMetadata = vi
			.spyOn( sessionMetadata, 'deleteSessionMetadata' )
			.mockRejectedValueOnce( new Error( 'Failed to write the config.' ) );

		try {
			await expect(
				deleteAiSessionsForSite( sessionsRoot, { id: 'site-1', path: '/sites/one' } )
			).rejects.toThrow( 'Failed to write the config.' );
		} finally {
			deleteSessionMetadata.mockRestore();
		}

		await expect( listAiSessions( sessionsRoot ) ).resolves.toEqual( [] );
	} );
} );
