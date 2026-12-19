import { createHash, randomBytes } from 'crypto';
import fs from 'fs';
import { DatabaseSync } from 'node:sqlite';
import os from 'os';
import path from 'path';
import { updateConfig } from '@studio/common/lib/config/store';
import {
	deleteAllCheckpoints,
	deleteCheckpoint,
	listCheckpoints,
	restoreCheckpoint,
	saveCheckpoint,
	saveCheckpointBefore,
} from 'cli/lib/checkpoints';
import type { Logger } from 'cli/logger';

const DATABASE = 'wp-content/database/.ht.sqlite';
const MB = 1024 * 1024;

describe( 'checkpoint store', () => {
	let root: string;
	let site: { id: string; path: string };

	const at = ( relativePath: string ) => path.join( site.path, relativePath );
	const write = ( relativePath: string, content: string | Buffer, mode = 0o644 ) => {
		fs.mkdirSync( path.dirname( at( relativePath ) ), { recursive: true } );
		fs.writeFileSync( at( relativePath ), content );
		fs.chmodSync( at( relativePath ), mode );
	};
	const query = ( sql: string ) => {
		const database = new DatabaseSync( at( DATABASE ) );
		database.exec( sql );
		database.close();
	};
	const rows = () => {
		const database = new DatabaseSync( at( DATABASE ), { readOnly: true } );
		const result = database.prepare( 'SELECT * FROM wp_options ORDER BY option_name' ).all();
		database.close();
		return result;
	};
	const storeSize = () =>
		fs.statSync( path.join( root, 'config', 'checkpoints', site.id, 'checkpoints.sqlite' ) ).size;

	// Every path in the site folder but the database, which `rows` compares.
	const folderState = () => {
		const state: Record< string, string > = {};
		const visit = ( folder: string ) => {
			for ( const name of fs.readdirSync( at( folder ) ) ) {
				const relativePath = folder ? `${ folder }/${ name }` : name;
				const stat = fs.lstatSync( at( relativePath ) );
				if ( stat.isSymbolicLink() ) {
					state[ relativePath ] = `symlink ${ fs.readlinkSync( at( relativePath ) ) }`;
				} else if ( stat.isDirectory() ) {
					state[ relativePath ] = `folder ${ stat.mode & 0o777 }`;
					visit( relativePath );
				} else if ( ! relativePath.startsWith( DATABASE ) ) {
					const hash = createHash( 'sha256' )
						.update( fs.readFileSync( at( relativePath ) ) )
						.digest( 'hex' );
					state[ relativePath ] = `file ${ stat.mode & 0o777 } ${ hash }`;
				}
			}
		};
		visit( '' );
		return state;
	};
	const state = () => ( { files: folderState(), rows: rows() } );

	beforeEach( () => {
		root = fs.mkdtempSync( path.join( os.tmpdir(), 'checkpoints-' ) );
		vi.stubEnv( 'DEV_CONFIG_DIR', path.join( root, 'config' ) );
		site = { id: 'site-id', path: path.join( root, 'site' ) };
		write( 'wp-config.php', '<?php' );
		write( 'wp-content/themes/theme/style.css', 'body { color: black; }\n'.repeat( 200 ) );
		write( DATABASE, '' );
		query(
			`CREATE TABLE wp_options ( option_name TEXT PRIMARY KEY, option_value TEXT );
			INSERT INTO wp_options VALUES ( 'blogname', 'Site' ), ( 'blogdescription', 'Tagline' );`
		);
	} );

	afterEach( () => {
		vi.unstubAllEnvs();
		vi.restoreAllMocks();
		vi.useRealTimers();
		fs.rmSync( root, { recursive: true, force: true } );
	} );

	it( 'restores the folder to exactly its files, modes, empty folders and symlinks, and the database to its rows', async () => {
		write( 'wp-content/plugins/tool/run.sh', 'echo run', 0o755 );
		fs.mkdirSync( at( 'wp-content/uploads/empty' ), { recursive: true } );
		fs.symlinkSync( '../themes/theme', at( 'wp-content/plugins/linked' ) );
		// A running site keeps its latest writes in the database's write-ahead log.
		const running = new DatabaseSync( at( DATABASE ) );
		running.exec( "PRAGMA journal_mode = WAL; INSERT INTO wp_options VALUES ( 'logged', 'yes' );" );
		const saved = {
			files: folderState(),
			rows: running.prepare( 'SELECT * FROM wp_options ORDER BY option_name' ).all(),
		};
		const checkpoint = await saveCheckpoint( site, { kind: 'manual', name: 'Before' } );
		running.close();

		write( 'wp-content/themes/theme/style.css', 'body { color: red; }' );
		fs.chmodSync( at( 'wp-content/plugins/tool/run.sh' ), 0o644 );
		write( 'wp-content/uploads/new.jpg', randomBytes( 100 ) );
		fs.rmdirSync( at( 'wp-content/uploads/empty' ) );
		fs.unlinkSync( at( 'wp-content/plugins/linked' ) );
		write( 'wp-content/plugins/linked/plugin.php', '<?php' );
		query( "UPDATE wp_options SET option_value = 'Renamed' WHERE option_name = 'blogname'" );
		for ( const companion of [ '-wal', '-shm', '-journal' ] ) {
			write( DATABASE + companion, '' );
		}

		await restoreCheckpoint( site, checkpoint.id );

		for ( const companion of [ '-wal', '-shm', '-journal' ] ) {
			expect( fs.existsSync( at( DATABASE + companion ) ) ).toBe( false );
		}
		expect( state() ).toEqual( saved );
	} );

	it( 'lists a "Before restore" checkpoint whose restore undoes the restore', async () => {
		const checkpoint = await saveCheckpoint( site, { kind: 'manual' } );
		write( 'wp-content/themes/theme/style.css', 'body { color: red; }' );
		query( "UPDATE wp_options SET option_value = 'Renamed' WHERE option_name = 'blogname'" );
		const changed = state();

		const beforeRestore = await restoreCheckpoint( site, checkpoint.id );

		expect( beforeRestore.origin ).toEqual( { kind: 'restore' } );
		expect( ( await listCheckpoints( site.id ) )[ 0 ].id ).toBe( beforeRestore.id );
		await restoreCheckpoint( site, beforeRestore.id );
		expect( state() ).toEqual( changed );
	} );

	it( 'lets the latest checkpoint undo a restore of a site unchanged since it, adding none', async () => {
		const older = await saveCheckpoint( site, { kind: 'manual' } );
		write( 'wp-content/themes/theme/style.css', 'body { color: red; }' );
		query( "UPDATE wp_options SET option_value = 'Renamed' WHERE option_name = 'blogname'" );
		const latest = await saveCheckpoint( site, { kind: 'pull' } );
		const current = state();

		const undo = await restoreCheckpoint( site, older.id );

		expect( undo ).toEqual( latest );
		expect( ( await listCheckpoints( site.id ) ).map( ( { id } ) => id ) ).toEqual( [
			latest.id,
			older.id,
		] );
		await restoreCheckpoint( site, latest.id );
		expect( state() ).toEqual( current );
	} );

	it( 'adds nothing when nothing changed, database included, and kilobytes for a small change to a file or the database', async () => {
		// A database and uploads of a few megabytes, neither of which compresses.
		query( 'CREATE TABLE wp_postmeta ( meta_id INTEGER PRIMARY KEY, meta_value BLOB )' );
		const database = new DatabaseSync( at( DATABASE ) );
		const insert = database.prepare( 'INSERT INTO wp_postmeta ( meta_value ) VALUES ( ? )' );
		// One transaction: a commit per row syncs the disk each time, which is slow on CI.
		database.exec( 'BEGIN' );
		for ( let row = 0; row < 4000; row++ ) {
			insert.run( randomBytes( 1000 ) );
		}
		database.exec( 'COMMIT' );
		database.close();
		write( 'wp-content/uploads/photo.jpg', randomBytes( 4 * MB ) );
		const first = await saveCheckpoint( site, { kind: 'pull' } );

		let before = storeSize();
		const unchanged = await saveCheckpoint( site, { kind: 'import' } );
		expect( unchanged ).toEqual( first );
		expect( await listCheckpoints( site.id ) ).toEqual( [ first ] );
		expect( storeSize() ).toBe( before );

		before = storeSize();
		fs.appendFileSync(
			at( 'wp-content/themes/theme/style.css' ),
			randomBytes( 2000 ).toString( 'hex' )
		);
		await saveCheckpoint( site, { kind: 'manual' } );
		expect( storeSize() - before ).toBeLessThan( 300 * 1024 );

		before = storeSize();
		query(
			`INSERT INTO wp_options VALUES ( 'new_option', 'value' );
			UPDATE wp_options SET option_value = 'Renamed' WHERE option_name = 'blogname';`
		);
		await saveCheckpoint( site, { kind: 'manual' } );
		expect( storeSize() - before ).toBeLessThan( 300 * 1024 );
	}, 30_000 );

	describe( 'reading only changed files', () => {
		// The site files a save opens to read, relative to the site.
		const filesRead = ( opened: { mock: { calls: unknown[][] } } ) =>
			opened.mock.calls
				.map( ( [ file ] ) => path.relative( site.path, String( file ) ) )
				.filter( ( file ) => ! file.startsWith( '..' ) )
				.sort();
		// Files saved a few seconds after their last change keep their fingerprints.
		const settle = () => {
			vi.useFakeTimers( { toFake: [ 'Date' ] } );
			vi.setSystemTime( Date.now() + 10_000 );
		};

		it( 'reads only the files changed since the save that last read them', async () => {
			write( 'wp-content/uploads/photo.jpg', randomBytes( MB ) );
			settle();
			const first = await saveCheckpoint( site, { kind: 'pull' } );
			write( 'wp-content/themes/theme/style.css', 'body { color: red; }' );
			const changed = state();
			const opened = vi.spyOn( fs, 'openSync' );

			const second = await saveCheckpoint( site, { kind: 'pull' } );

			expect( filesRead( opened ) ).toEqual( [ 'wp-content/themes/theme/style.css' ] );
			await restoreCheckpoint( site, first.id );
			await restoreCheckpoint( site, second.id );
			expect( state() ).toEqual( changed );
		} );

		it( 'reads a file again while its timestamps are too recent to tell a later change apart', async () => {
			// A filesystem whose timestamps haven't moved since the first write, as FAT's within 2 s.
			const stamp = BigInt( Date.now() ) * BigInt( 1e6 );
			const lstat = fs.lstatSync;
			vi.spyOn( fs, 'lstatSync' ).mockImplementation( ( ( file: string, options: never ) => {
				const stat = lstat( file, options ) as fs.BigIntStats | fs.Stats | undefined;
				if ( stat && 'mtimeNs' in stat ) {
					stat.mtimeNs = stamp;
					stat.ctimeNs = stamp;
				}
				return stat;
			} ) as typeof fs.lstatSync );
			const first = await saveCheckpoint( site, { kind: 'pull' } );

			write( 'wp-config.php', '<?PHP' );

			expect( ( await saveCheckpoint( site, { kind: 'pull' } ) ).id ).not.toBe( first.id );
		} );

		it( 'reads every file of a store saved before fingerprints once', async () => {
			settle();
			await saveCheckpoint( site, { kind: 'pull' } );
			const store = new DatabaseSync(
				path.join( root, 'config', 'checkpoints', site.id, 'checkpoints.sqlite' )
			);
			store.exec( 'ALTER TABLE versions DROP COLUMN fingerprint' );
			store.close();
			const opened = vi.spyOn( fs, 'openSync' );

			await saveCheckpoint( site, { kind: 'pull' } );
			expect( filesRead( opened ) ).toEqual( [
				'wp-config.php',
				'wp-content/themes/theme/style.css',
			] );
			opened.mockClear();
			await saveCheckpoint( site, { kind: 'pull' } );
			expect( filesRead( opened ) ).toEqual( [] );
		} );
	} );

	it.each( [ 'oldest', 'middle', 'latest' ] as const )(
		'deleting the %s checkpoint drops the data only it holds and leaves every other one restoring exactly',
		async ( which ) => {
			// Each checkpoint alone holds one megabyte that doesn't compress.
			const states: ReturnType< typeof state >[] = [];
			const ids: string[] = [];
			for ( const [ index, name ] of [ 'a', 'b', 'c' ].entries() ) {
				fs.rmSync( at( 'wp-content/uploads' ), { recursive: true, force: true } );
				write( `wp-content/uploads/${ name }.jpg`, randomBytes( MB ) );
				query( `UPDATE wp_options SET option_value = '${ name }' WHERE option_name = 'blogname'` );
				states.push( state() );
				ids.push( ( await saveCheckpoint( site, { kind: 'manual', name: String( index ) } ) ).id );
			}
			const index = { oldest: 0, middle: 1, latest: 2 }[ which ];

			const before = storeSize();
			await deleteCheckpoint( site.id, ids[ index ] );

			expect( before - storeSize() ).toBeGreaterThan( MB * 0.8 );
			expect( before - storeSize() ).toBeLessThan( MB * 1.2 );
			write( 'wp-content/uploads/d.jpg', randomBytes( 1000 ) );
			states.push( state() );
			ids.push( ( await saveCheckpoint( site, { kind: 'manual' } ) ).id );
			for ( const [ position, id ] of ids.entries() ) {
				if ( position !== index ) {
					await restoreCheckpoint( site, id );
					expect( state() ).toEqual( states[ position ] );
				}
			}
		}
	);

	it( 'deletes all of a site’s checkpoints and their data', async () => {
		write( 'wp-content/uploads/photo.jpg', randomBytes( MB ) );
		await saveCheckpoint( site, { kind: 'manual' } );
		await saveCheckpoint( site, { kind: 'manual' } );
		const before = storeSize();

		await deleteAllCheckpoints( site.id );

		expect( await listCheckpoints( site.id ) ).toEqual( [] );
		expect( before - storeSize() ).toBeGreaterThan( 0.8 * MB );
	} );

	it( 'saves a "Before pull" checkpoint, none while automatic checkpoints are off, and stops the pull when it can’t', async () => {
		const logger = { reportStart: vi.fn(), reportSuccess: vi.fn() } as unknown as Logger< string >;
		const pulled = { ...site, name: 'Site', port: 8881, phpVersion: '8.3' };

		await saveCheckpointBefore( pulled, 'pull', logger, 'save' );
		expect( ( await listCheckpoints( site.id ) ).map( ( { origin } ) => origin ) ).toEqual( [
			{ kind: 'pull' },
		] );

		fs.rmSync( site.path, { recursive: true } );
		await expect( saveCheckpointBefore( pulled, 'pull', logger, 'save' ) ).rejects.toThrow(
			'Couldn’t save a checkpoint of the site, so it was left unchanged'
		);

		await updateConfig( ( { preferences } ) => {
			preferences.checkpointsEnabled = false;
		} );
		await saveCheckpointBefore( pulled, 'pull', logger, 'save' );
		expect( logger.reportStart ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'never reuses an id after the site’s checkpoints are all removed', async () => {
		const first = await saveCheckpoint( site, { kind: 'manual' } );
		fs.rmSync( path.join( root, 'config', 'checkpoints', site.id ), { recursive: true } );

		const second = await saveCheckpoint( site, { kind: 'manual' } );

		expect( second.id ).not.toBe( first.id );
	} );

	it( 'deletes automatic checkpoints after 30 days, never manual ones', async () => {
		vi.useFakeTimers( { toFake: [ 'Date' ] } );
		vi.setSystemTime( new Date( '2026-01-01T00:00:00Z' ) );
		await saveCheckpoint( site, { kind: 'pull' } );
		write( 'wp-content/themes/theme/style.css', 'body { color: red; }' );
		const oldManual = await saveCheckpoint( site, { kind: 'manual' } );
		vi.setSystemTime( new Date( '2026-02-05T00:00:00Z' ) );
		write( 'wp-content/themes/theme/style.css', 'body { color: blue; }' );
		const recent = await saveCheckpoint( site, { kind: 'import' } );

		expect( ( await listCheckpoints( site.id ) ).map( ( { id } ) => id ) ).toEqual( [
			recent.id,
			oldManual.id,
		] );
	} );

	it( 'keeps an automatic checkpoint that serves a save for 30 days counted from then', async () => {
		vi.useFakeTimers( { toFake: [ 'Date' ] } );
		vi.setSystemTime( new Date( '2026-01-01T00:00:00Z' ) );
		const saved = await saveCheckpoint( site, { kind: 'pull' } );

		vi.setSystemTime( new Date( '2026-01-25T00:00:00Z' ) );
		const served = await saveCheckpoint( site, {
			kind: 'prompt',
			prompt: 'Make the header blue',
		} );

		expect( served ).toEqual( saved );
		vi.setSystemTime( new Date( '2026-02-23T23:00:00Z' ) );
		const first = await saveCheckpoint( site, { kind: 'manual' } );
		expect( ( await listCheckpoints( site.id ) ).map( ( { id } ) => id ) ).toEqual( [
			first.id,
			saved.id,
		] );
		vi.setSystemTime( new Date( '2026-02-24T01:00:00Z' ) );
		const second = await saveCheckpoint( site, { kind: 'manual' } );
		expect( ( await listCheckpoints( site.id ) ).map( ( { id } ) => id ) ).toEqual( [
			second.id,
			first.id,
		] );
	} );

	it( 'adds a manual checkpoint even when nothing changed, holding no data of its own', async () => {
		const automatic = await saveCheckpoint( site, {
			kind: 'prompt',
			prompt: 'Make the header blue',
		} );
		const before = storeSize();

		const manual = await saveCheckpoint( site, { kind: 'manual', name: 'Before redesign' } );

		expect( manual.origin ).toEqual( { kind: 'manual', name: 'Before redesign' } );
		expect( ( await listCheckpoints( site.id ) ).map( ( { id } ) => id ) ).toEqual( [
			manual.id,
			automatic.id,
		] );
		expect( storeSize() - before ).toBeLessThanOrEqual( 2 * 65536 );
	} );

	it( 'deletes the oldest automatic checkpoints past the storage cap, keeping manual ones and the latest', async () => {
		const storageCap = 4.5 * MB;
		const saveWithUpload = async ( kind: 'manual' | 'pull' ) => {
			fs.rmSync( at( 'wp-content/uploads' ), { recursive: true, force: true } );
			write( 'wp-content/uploads/photo.jpg', randomBytes( MB ) );
			return ( await saveCheckpoint( site, { kind }, { storageCap } ) ).id;
		};
		const manual = await saveWithUpload( 'manual' );
		const first = await saveWithUpload( 'pull' );
		const second = await saveWithUpload( 'pull' );
		expect( ( await listCheckpoints( site.id ) ).map( ( { id } ) => id ) ).toEqual( [
			second,
			first,
			manual,
		] );

		const third = await saveWithUpload( 'pull' );

		expect( ( await listCheckpoints( site.id ) ).map( ( { id } ) => id ) ).toEqual( [
			third,
			second,
			manual,
		] );
		expect( storeSize() ).toBeLessThanOrEqual( storageCap );

		// A site whose own files pass the cap keeps its latest checkpoint.
		write( 'wp-content/uploads/video.mp4', randomBytes( 3 * MB ) );
		const large = ( await saveCheckpoint( site, { kind: 'pull' }, { storageCap } ) ).id;

		expect( ( await listCheckpoints( site.id ) ).map( ( { id } ) => id ) ).toEqual( [
			large,
			manual,
		] );
	} );
} );
