import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { createLogStream } from 'src/logging';

it( 'flushes queued writes when a log entry crosses the size limit', async () => {
	const directory = await mkdtemp( path.join( os.tmpdir(), 'studio-logs-' ) );
	onTestFinished( () => rm( directory, { recursive: true, force: true } ) );
	const stream = createLogStream( directory );
	await once( stream, 'open' );

	const rotated = once( stream, 'rotate' );
	const firstClosed = once( stream, 'close' );
	stream.write( 'x'.repeat( 5 * 1024 * 1024 - 1 ) );
	stream.write( 'last entry\n' );
	stream.write( 'next entry\n' );

	const [ firstFile, secondFile ] = await rotated;
	try {
		await firstClosed;
	} finally {
		const closed = once( stream, 'close' );
		stream.end( '' );
		await closed;
	}

	expect( await readFile( firstFile, 'utf8' ) ).toMatch( /last entry\n$/ );
	expect( await readFile( secondFile, 'utf8' ) ).toBe( 'next entry\n' );
} );
