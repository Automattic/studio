import { createHash, randomBytes } from 'crypto';
import fs from 'fs';
import { DatabaseSync } from 'node:sqlite';
import os from 'os';
import path from 'path';
import { readConfig, updateConfig } from '@studio/common/lib/config/store';
import {
	deleteCheckpoint,
	listCheckpoints,
	pruneCheckpoints,
	restoreCheckpoint,
	saveCheckpoint,
} from 'cli/lib/checkpoints';

const DATABASE = 'wp-content/database/.ht.sqlite';
const MB = 1024 * 1024;

describe( 'checkpoint store', () => {
	let root: string;
	let site: { id: string; name: string; path: string };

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
		site = { id: 'site-id', name: 'My Site', path: path.join( root, 'site' ) };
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
		for ( let row = 0; row < 4000; row++ ) {
			insert.run( randomBytes( 1000 ) );
		}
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
	} );

	it.each( [ 'oldest', 'middle', 'latest' ] as const )(
		'deleting the %s checkpoint frees about what it reports and leaves every other one restoring exactly',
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
			const { frees } = ( await listCheckpoints( site.id ) ).find(
				( checkpoint ) => checkpoint.id === ids[ index ]
			)!;
			expect( frees ).toBeGreaterThan( MB );

			const before = storeSize();
			await deleteCheckpoint( site.id, ids[ index ] );

			expect( before - storeSize() ).toBeGreaterThan( frees * 0.8 );
			expect( before - storeSize() ).toBeLessThan( frees * 1.2 );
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

	it( 'never reuses an id after the site’s checkpoints are all removed', async () => {
		const first = await saveCheckpoint( site, { kind: 'manual' } );
		fs.rmSync( path.join( root, 'config', 'checkpoints', site.id ), { recursive: true } );

		const second = await saveCheckpoint( site, { kind: 'manual' } );

		expect( second.id ).not.toBe( first.id );
	} );

	it( 'deletes automatic checkpoints older than the retention setting, never manual ones, and none for Forever', async () => {
		await updateConfig( ( { preferences } ) => {
			preferences.checkpointRetention = '7';
		} );
		vi.useFakeTimers( { toFake: [ 'Date' ] } );
		vi.setSystemTime( new Date( '2026-01-01T00:00:00Z' ) );
		const oldAutomatic = await saveCheckpoint( site, { kind: 'pull' } );
		write( 'wp-content/themes/theme/style.css', 'body { color: red; }' );
		const oldManual = await saveCheckpoint( site, { kind: 'manual' } );
		vi.setSystemTime( new Date( '2026-01-09T00:00:00Z' ) );
		write( 'wp-content/themes/theme/style.css', 'body { color: blue; }' );
		const recent = await saveCheckpoint( site, { kind: 'import' } );

		expect( ( await listCheckpoints( site.id ) ).map( ( { id } ) => id ) ).toEqual( [
			recent.id,
			oldManual.id,
		] );
		expect( oldAutomatic.id ).toBeDefined();

		await updateConfig( ( { preferences } ) => {
			preferences.checkpointRetention = 'forever';
		} );
		vi.setSystemTime( new Date( '2027-01-01T00:00:00Z' ) );
		await pruneCheckpoints( site );
		expect( await listCheckpoints( site.id ) ).toHaveLength( 2 );
	} );

	it( 'keeps an automatic checkpoint that serves a save for the retention counted from then', async () => {
		await updateConfig( ( { preferences } ) => {
			preferences.checkpointRetention = '7';
		} );
		vi.useFakeTimers( { toFake: [ 'Date' ] } );
		vi.setSystemTime( new Date( '2026-01-01T00:00:00Z' ) );
		const saved = await saveCheckpoint( site, { kind: 'pull' } );

		vi.setSystemTime( new Date( '2026-01-09T00:00:00Z' ) );
		const served = await saveCheckpoint( site, {
			kind: 'prompt',
			prompt: 'Make the header blue',
			chatTitle: 'Header',
		} );

		expect( served ).toEqual( saved );
		vi.setSystemTime( new Date( '2026-01-15T23:00:00Z' ) );
		await pruneCheckpoints( site );
		expect( await listCheckpoints( site.id ) ).toEqual( [ saved ] );
		vi.setSystemTime( new Date( '2026-01-16T01:00:00Z' ) );
		await pruneCheckpoints( site );
		expect( await listCheckpoints( site.id ) ).toEqual( [] );
	} );

	it( 'makes the latest checkpoint manual, with the name given or its own, when saved by hand with nothing changed, so no cleanup deletes it', async () => {
		await updateConfig( ( { preferences } ) => {
			preferences.checkpointRetention = '7';
		} );
		vi.useFakeTimers( { toFake: [ 'Date' ] } );
		vi.setSystemTime( new Date( '2026-01-01T00:00:00Z' ) );
		const automatic = await saveCheckpoint( site, {
			kind: 'prompt',
			prompt: 'Make the header blue',
			chatTitle: 'Header',
		} );

		const manual = await saveCheckpoint( site, { kind: 'manual', name: 'Before redesign' } );

		expect( manual ).toEqual( {
			...automatic,
			origin: { kind: 'manual', name: 'Before redesign' },
		} );
		expect( await listCheckpoints( site.id ) ).toEqual( [ manual ] );
		expect( await saveCheckpoint( site, { kind: 'manual' } ) ).toEqual( manual );
		vi.setSystemTime( new Date( '2027-01-01T00:00:00Z' ) );
		write( 'wp-content/uploads/photo.jpg', randomBytes( MB ) );
		const next = await saveCheckpoint( site, { kind: 'pull' }, { storageCap: 1 } );
		expect( ( await listCheckpoints( site.id ) ).map( ( { id } ) => id ) ).toEqual( [
			next.id,
			manual.id,
		] );
	} );

	it( 'deletes the oldest automatic checkpoints past the storage cap, keeping manual ones and the latest, and records the notice once', async () => {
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
		expect( ( await readConfig() ).preferences.checkpointCapNotice ).toEqual( {
			siteName: 'My Site',
			shown: false,
		} );

		// A site whose own files pass the cap keeps its latest checkpoint, after a save and on prune.
		await updateConfig( ( { preferences } ) => {
			preferences.checkpointCapNotice = { siteName: 'My Site', shown: true };
		} );
		write( 'wp-content/uploads/video.mp4', randomBytes( 3 * MB ) );
		const large = ( await saveCheckpoint( site, { kind: 'pull' }, { storageCap } ) ).id;

		expect( ( await listCheckpoints( site.id ) ).map( ( { id } ) => id ) ).toEqual( [
			large,
			manual,
		] );
		await pruneCheckpoints( site, { storageCap } );
		expect( ( await listCheckpoints( site.id ) ).map( ( { id } ) => id ) ).toEqual( [
			large,
			manual,
		] );
		expect( ( await readConfig() ).preferences.checkpointCapNotice ).toEqual( {
			siteName: 'My Site',
			shown: true,
		} );
	} );
} );
