import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { openSnapshotStore, SnapshotNotFoundError, type SnapshotStore, type Source } from './index';

const MB = 1024 * 1024;

describe( 'snapshot store', () => {
	let root: string;
	let file: string;
	let source: Source;
	let store: SnapshotStore< { label: string } >;

	const at = ( relativePath: string ) => path.join( source.folder, relativePath );
	const write = ( relativePath: string, content: string | Buffer, mode = 0o644 ) => {
		fs.mkdirSync( path.dirname( at( relativePath ) ), { recursive: true } );
		fs.writeFileSync( at( relativePath ), content );
		fs.chmodSync( at( relativePath ), mode );
	};
	const save = async ( label: string, addIfUnchanged = false ) =>
		( await store.save( source, { metadata: { label }, addIfUnchanged } ) ).snapshot;
	const restore = ( id: string ) => store.restore( id, source, { metadata: { label: 'undo' } } );
	const open = () =>
		openSnapshotStore( file, {
			parseMetadata: ( value ) => value as { label: string },
		} );

	// Every path in the folder, with its kind, mode and content.
	const state = () => {
		const result: Record< string, string > = {};
		const visit = ( folder: string ) => {
			for ( const name of fs.readdirSync( at( folder ) ) ) {
				const relativePath = folder ? `${ folder }/${ name }` : name;
				const stat = fs.lstatSync( at( relativePath ) );
				if ( stat.isSymbolicLink() ) {
					result[ relativePath ] = `symlink ${ fs.readlinkSync( at( relativePath ) ) }`;
				} else if ( stat.isDirectory() ) {
					result[ relativePath ] = `folder ${ stat.mode & 0o777 }`;
					visit( relativePath );
				} else {
					const hash = createHash( 'sha256' )
						.update( fs.readFileSync( at( relativePath ) ) )
						.digest( 'hex' );
					result[ relativePath ] = `file ${ stat.mode & 0o777 } ${ hash }`;
				}
			}
		};
		visit( '' );
		return result;
	};

	// The folder's files a save opens to read, relative to the folder.
	const filesRead = ( opened: { mock: { calls: unknown[][] } } ) =>
		opened.mock.calls
			.map( ( [ opened ] ) =>
				path.relative( source.folder, String( opened ) ).split( path.sep ).join( '/' )
			)
			.filter( ( relativePath ) => ! relativePath.startsWith( '..' ) )
			.sort();
	// Files saved a few seconds after their last change keep their fingerprints.
	const settle = () => {
		vi.useFakeTimers( { toFake: [ 'Date' ] } );
		vi.setSystemTime( Date.now() + 10_000 );
	};

	beforeEach( async () => {
		root = fs.mkdtempSync( path.join( os.tmpdir(), 'snapshots-' ) );
		file = path.join( root, 'store', 'snapshots.sqlite' );
		source = { folder: path.join( root, 'folder' ) };
		write( 'index.php', '<?php' );
		write( 'theme/style.css', 'body { color: black; }\n'.repeat( 200 ) );
		store = await open();
	} );

	afterEach( () => {
		store[ Symbol.dispose ]();
		vi.useRealTimers();
		vi.restoreAllMocks();
		fs.rmSync( root, { recursive: true, force: true } );
	} );

	it( 'restores the folder to exactly its files, modes, empty folders and symlinks, leaving out what it excludes', async () => {
		write( 'tool/run.sh', 'echo run', 0o755 );
		fs.mkdirSync( at( 'uploads/empty' ), { recursive: true } );
		fs.symlinkSync( '../theme', at( 'tool/linked' ) );
		source.exclude = [ 'cache' ];
		write( 'cache/page.html', 'cached' );
		const saved = state();
		const snapshot = await save( 'Before' );

		write( 'theme/style.css', 'body { color: red; }' );
		fs.chmodSync( at( 'tool/run.sh' ), 0o644 );
		write( 'uploads/new.jpg', randomBytes( 100 ) );
		fs.rmdirSync( at( 'uploads/empty' ) );
		fs.unlinkSync( at( 'tool/linked' ) );
		write( 'tool/linked/plugin.php', '<?php' );
		write( 'cache/page.html', 'cached later' );
		const cached = state()[ 'cache/page.html' ];

		await restore( snapshot.id );

		expect( state() ).toEqual( { ...saved, 'cache/page.html': cached } );
	} );

	it( 'returns a snapshot of the folder before the restore, whose restore undoes it', async () => {
		const snapshot = await save( 'First' );
		write( 'theme/style.css', 'body { color: red; }' );
		const changed = state();

		const before = await restore( snapshot.id );

		expect( before.metadata ).toEqual( { label: 'undo' } );
		expect( store.list()[ 0 ].id ).toBe( before.id );
		await restore( before.id );
		expect( state() ).toEqual( changed );
	} );

	it( 'returns the latest snapshot when nothing changed, unless asked to add one, and stores kilobytes for a small change', async () => {
		write( 'uploads/photo.jpg', randomBytes( 4 * MB ) );
		const first = await save( 'First' );
		const size = store.sizeOnDisk();

		const { snapshot, reused } = await store.save( source, { metadata: { label: 'Again' } } );

		expect( reused ).toBe( true );
		expect( snapshot ).toEqual( { ...first, usedAt: expect.any( String ) } );
		expect( store.sizeOnDisk() ).toBe( size );

		const added = await save( 'Named', true );
		expect( store.list().map( ( { id } ) => id ) ).toEqual( [ added.id, first.id ] );
		expect( store.sizeOnDisk() - size ).toBeLessThanOrEqual( 2 * 65536 );

		const before = store.sizeOnDisk();
		fs.appendFileSync( at( 'theme/style.css' ), randomBytes( 2000 ).toString( 'hex' ) );
		await save( 'Small change' );
		expect( store.sizeOnDisk() - before ).toBeLessThan( 300 * 1024 );
	} );

	it.each( [ 'oldest', 'middle', 'latest' ] as const )(
		'deleting the %s snapshot drops the data only it holds and leaves every other one restoring exactly',
		async ( which ) => {
			// Each snapshot alone holds one megabyte that doesn't compress.
			const states: ReturnType< typeof state >[] = [];
			const ids: string[] = [];
			for ( const name of [ 'a', 'b', 'c' ] ) {
				fs.rmSync( at( 'uploads' ), { recursive: true, force: true } );
				write( `uploads/${ name }.jpg`, randomBytes( MB ) );
				states.push( state() );
				ids.push( ( await save( name ) ).id );
			}
			const index = { oldest: 0, middle: 1, latest: 2 }[ which ];

			const before = store.sizeOnDisk();
			store.delete( [ ids[ index ] ] );

			expect( before - store.sizeOnDisk() ).toBeGreaterThan( MB * 0.8 );
			expect( before - store.sizeOnDisk() ).toBeLessThan( MB * 1.2 );
			write( 'uploads/d.jpg', randomBytes( 1000 ) );
			states.push( state() );
			ids.push( ( await save( 'd' ) ).id );
			for ( const [ position, id ] of ids.entries() ) {
				if ( position !== index ) {
					await restore( id );
					expect( state() ).toEqual( states[ position ] );
				}
			}
		}
	);

	it( 'keeps chunks shared by different files and drops chunks from an abandoned first pass', async () => {
		const shared = randomBytes( MB );
		write( 'uploads/first.jpg', shared );
		const first = await save( 'First' );
		const size = store.sizeOnDisk();
		fs.rmSync( at( 'uploads/first.jpg' ) );
		write( 'uploads/second.jpg', shared );
		write( 'uploads/draft.jpg', randomBytes( MB ) );
		source.stable = () => {
			fs.rmSync( at( 'uploads/draft.jpg' ) );
			return () => {};
		};
		const second = await save( 'Second' );
		delete source.stable;
		const expected = state();

		store.delete( [ first.id ] );

		expect( store.sizeOnDisk() - size ).toBeLessThan( MB * 0.2 );
		fs.rmSync( at( 'uploads/second.jpg' ) );
		await restore( second.id );
		expect( state() ).toEqual( expected );
	} );

	it( 'keeps every older snapshot restoring exactly after the latest is deleted and a save takes its place', async () => {
		const saved = new Map< string, ReturnType< typeof state > >();
		const keep = async ( label: string ) => saved.set( ( await save( label ) ).id, state() );
		await keep( 'First' );
		write( 'index.php', '<?php // second' );
		await keep( 'Second' );
		write( 'index.php', '<?php // third' );
		write( 'theme/style.css', 'body { color: red; }' );
		write( 'uploads/photo.jpg', randomBytes( 1000 ) );
		store.delete( [ ( await save( 'Third' ) ).id ] );

		// The first two snapshots' style.css, whose version the deleted snapshot ended.
		write( 'theme/style.css', 'body { color: black; }\n'.repeat( 200 ) );
		write( 'index.php', '<?php // fourth' );
		await keep( 'Fourth' );
		write( 'uploads/photo.jpg', randomBytes( 1000 ) );
		await keep( 'Fifth' );

		for ( const [ id, expected ] of saved ) {
			await restore( id );
			expect( state() ).toEqual( expected );
		}
	} );

	it( 'deletes every snapshot and its data', async () => {
		write( 'uploads/photo.jpg', randomBytes( MB ) );
		await save( 'First' );
		await save( 'Second', true );
		const before = store.sizeOnDisk();

		store.deleteAll();

		expect( store.list() ).toEqual( [] );
		expect( before - store.sizeOnDisk() ).toBeGreaterThan( 0.8 * MB );
	} );

	it( 'throws for a snapshot it doesn’t have, and never reuses an id after the store is removed', async () => {
		const first = await save( 'First' );
		await expect( restore( 'missing' ) ).rejects.toThrow( SnapshotNotFoundError );
		expect( () => store.delete( [ 'missing' ] ) ).toThrow( SnapshotNotFoundError );

		store[ Symbol.dispose ]();
		fs.rmSync( file );
		store = await open();

		expect( ( await save( 'Second' ) ).id ).not.toBe( first.id );
	} );

	it( 'reads only the files changed since the save that last read them', async () => {
		write( 'uploads/photo.jpg', randomBytes( MB ) );
		settle();
		const first = await save( 'First' );
		write( 'theme/style.css', 'body { color: red; }' );
		const changed = state();
		const opened = vi.spyOn( fs, 'openSync' );

		const second = await save( 'Second' );

		expect( filesRead( opened ) ).toEqual( [ 'theme/style.css' ] );
		await restore( first.id );
		await restore( second.id );
		expect( state() ).toEqual( changed );
	} );

	it( 'reads a file again while its timestamps are too recent to tell a later change apart', async () => {
		// A filesystem whose timestamps haven't moved since the first write, as FAT's within 2 s.
		const stamp = BigInt( Date.now() ) * BigInt( 1e6 );
		const lstat = fs.lstatSync;
		vi.spyOn( fs, 'lstatSync' ).mockImplementation( ( ( target: string, options: never ) => {
			const stat = lstat( target, options ) as fs.BigIntStats | fs.Stats | undefined;
			if ( stat && 'mtimeNs' in stat ) {
				stat.mtimeNs = stamp;
				stat.ctimeNs = stamp;
			}
			return stat;
		} ) as typeof fs.lstatSync );
		const first = await save( 'First' );

		write( 'index.php', '<?PHP' );

		expect( ( await save( 'Second' ) ).id ).not.toBe( first.id );
	} );

	it( 'reads every file of a store saved before fingerprints once', async () => {
		settle();
		await save( 'First' );
		store[ Symbol.dispose ]();
		const db = new DatabaseSync( file );
		db.exec( 'ALTER TABLE versions DROP COLUMN fingerprint' );
		db.close();
		store = await open();
		const opened = vi.spyOn( fs, 'openSync' );

		await save( 'Second' );
		expect( filesRead( opened ) ).toEqual( [ 'index.php', 'theme/style.css' ] );
		opened.mockClear();
		await save( 'Third' );
		expect( filesRead( opened ) ).toEqual( [] );
	} );

	it( 'holds the folder stable only while it reads again what changed since its first read', async () => {
		write( 'uploads/photo.jpg', randomBytes( MB ) );
		settle();
		await save( 'First' );
		const release = vi.fn();
		const opened = vi.spyOn( fs, 'openSync' );
		source.stable = () => {
			// Written while the save first read the folder.
			write( 'data/live.db', 'committed' );
			expect( filesRead( opened ) ).toEqual( [] );
			return release;
		};

		const { snapshot } = await store.save( source, { metadata: { label: 'Second' } } );

		expect( release ).toHaveBeenCalledOnce();
		expect( filesRead( opened ) ).toEqual( [ 'data/live.db' ] );
		fs.rmSync( at( 'data' ), { recursive: true } );
		delete source.stable;
		await restore( snapshot.id );
		expect( fs.readFileSync( at( 'data/live.db' ), 'utf8' ) ).toBe( 'committed' );
	} );

	it( 'leaves out a file deleted after the folder was listed, as SQLite deletes its write-ahead log', async () => {
		write( 'data/live.db-wal', 'pages' );
		const openSync = fs.openSync;
		vi.spyOn( fs, 'openSync' ).mockImplementation( ( (
			...args: Parameters< typeof fs.openSync >
		) => {
			if ( String( args[ 0 ] ) === at( 'data/live.db-wal' ) ) {
				fs.rmSync( at( 'data/live.db-wal' ) );
			}
			return openSync( ...args );
		} ) as typeof fs.openSync );
		source.stable = () => () => {};

		const { snapshot } = await store.save( source, { metadata: { label: 'First' } } );

		vi.mocked( fs.openSync ).mockRestore();
		write( 'data/live.db-wal', 'later' );
		delete source.stable;
		await restore( snapshot.id );
		expect( fs.existsSync( at( 'data/live.db-wal' ) ) ).toBe( false );
		expect( fs.existsSync( at( 'index.php' ) ) ).toBe( true );
	} );

	it( 'leaves out a path deleted between reading its folder and looking at it', async () => {
		write( 'cache/entry', 'stale' );
		const lstatSync = fs.lstatSync;
		let removed = false;
		vi.spyOn( fs, 'lstatSync' ).mockImplementation( ( (
			...args: Parameters< typeof fs.lstatSync >
		) => {
			if ( ! removed && String( args[ 0 ] ) === at( 'cache' ) ) {
				removed = true;
				fs.rmSync( at( 'cache' ), { recursive: true } );
			}
			return lstatSync( ...args );
		} ) as typeof fs.lstatSync );

		const { snapshot } = await store.save( source, { metadata: { label: 'First' } } );

		vi.mocked( fs.lstatSync ).mockRestore();
		write( 'cache/entry', 'later' );
		await restore( snapshot.id );
		expect( fs.existsSync( at( 'cache' ) ) ).toBe( false );
	} );
} );
