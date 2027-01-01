import { once } from 'node:events';
import { PassThrough, Writable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { teeToBoundedTail } from '../run-wp-cli-command';

async function readText( stream: PassThrough ): Promise< string > {
	const chunks: Buffer[] = [];
	for await ( const chunk of stream ) {
		chunks.push( Buffer.from( chunk ) );
	}
	return Buffer.concat( chunks ).toString();
}

describe( 'teeToBoundedTail', () => {
	it( 'retains the last MiB in order across uneven chunks and multiple wraps', async () => {
		const source = new PassThrough();
		const tail = teeToBoundedTail( source );
		const chunks = [ 13, 8191, 650000, 470000, 1050000, 860000, 410000, 371 ].map(
			( length, index ) => Buffer.alloc( length, index )
		);
		for ( const chunk of chunks ) {
			source.write( chunk );
		}
		source.end();
		await once( tail, 'readable' );

		const expected = Buffer.concat( chunks ).subarray( -( 1024 * 1024 ) );
		expect( tail.read().equals( expected ) ).toBe( true );
	} );

	it( 'keeps short output without allocating a full MiB', async () => {
		const source = new PassThrough();
		const tail = teeToBoundedTail( source );
		source.write( 'Importing' );
		source.end( '…' );
		await once( tail, 'readable' );

		const result: Buffer = tail.read();
		expect( result.toString() ).toBe( 'Importing…' );
		expect( result.buffer.byteLength ).toBeLessThan( 1024 * 1024 );
	} );

	it( 'does not keep the entire backing store of an oversized chunk', async () => {
		const source = new PassThrough();
		const tail = teeToBoundedTail( source );
		source.end( Buffer.alloc( 2 * 1024 * 1024 ) );
		await once( tail, 'readable' );

		const result: Buffer = tail.read();
		expect( result.length ).toBe( 1024 * 1024 );
		expect( result.buffer.byteLength ).toBe( 1024 * 1024 );
	} );

	it( 'pauses for a slow destination, resumes on drain, and retains a 1 MiB tail', async () => {
		const source = new PassThrough();
		const received: Buffer[] = [];
		let releaseWrite: () => void;
		const destination = new Writable( {
			write( chunk, _encoding, callback ) {
				received.push( Buffer.from( chunk ) );
				releaseWrite = callback;
			},
			highWaterMark: 1,
		} );
		const onOutput = vi.fn();
		const tail = teeToBoundedTail( source, destination, onOutput ) as PassThrough;
		const resumeSpy = vi.spyOn( source, 'resume' );
		const output = Buffer.alloc( 1024 * 1024 + 1024, 'x' );

		source.write( output );
		expect( source.isPaused() ).toBe( true );
		expect( onOutput ).toHaveBeenCalledOnce();
		const drained = once( destination, 'drain' );
		releaseWrite!();
		await drained;
		expect( resumeSpy ).toHaveBeenCalledOnce();
		source.end();

		expect( await readText( tail ) ).toBe( output.subarray( -( 1024 * 1024 ) ).toString() );
		const receivedOutput = Buffer.concat( received );
		expect( receivedOutput.length ).toBe( output.length );
		expect( receivedOutput.equals( output ) ).toBe( true );
	} );

	it( 'propagates a destination error and destroys the source', async () => {
		const source = new PassThrough();
		const destination = new Writable( {
			write( _chunk, _encoding, callback ) {
				callback( new Error( 'terminal unavailable' ) );
			},
		} );
		const tail = teeToBoundedTail( source, destination );

		const failure = expect( readText( tail as PassThrough ) ).rejects.toThrow(
			'terminal unavailable'
		);
		source.write( 'progress' );

		await failure;
		expect( source.destroyed ).toBe( true );
	} );

	it( 'propagates a source error without retaining unbounded output', async () => {
		const source = new PassThrough();
		const tail = teeToBoundedTail( source ) as PassThrough;
		const failure = expect( readText( tail ) ).rejects.toThrow( 'import pipe failed' );

		source.emit( 'error', new Error( 'import pipe failed' ) );

		await failure;
	} );
} );
