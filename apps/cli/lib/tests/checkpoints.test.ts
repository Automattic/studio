import { execFileSync } from 'child_process';
import { createHash, randomBytes } from 'crypto';
import fs from 'fs';
import { DatabaseSync } from 'node:sqlite';
import os from 'os';
import path from 'path';
import { updateConfig } from '@studio/common/lib/config/store';
import {
	deleteAllCheckpoints,
	deleteCheckpoint,
	hasAutomaticCheckpoints,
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

	it( 'restores the database to its rows, with what a running site keeps in its write-ahead log', async () => {
		const running = new DatabaseSync( at( DATABASE ) );
		running.exec( "PRAGMA journal_mode = WAL; INSERT INTO wp_options VALUES ( 'logged', 'yes' );" );
		const saved = {
			files: folderState(),
			rows: running.prepare( 'SELECT * FROM wp_options ORDER BY option_name' ).all(),
		};
		const checkpoint = await saveCheckpoint( site, { kind: 'manual', name: 'Before' } );
		running.close();

		write( 'wp-content/themes/theme/style.css', 'body { color: red; }' );
		query( "UPDATE wp_options SET option_value = 'Renamed' WHERE option_name = 'blogname'" );

		await restoreCheckpoint( site, checkpoint.id );

		expect( fs.existsSync( at( `${ DATABASE }-shm` ) ) ).toBe( false );
		expect( state() ).toEqual( saved );
	} );

	it( 'leaves the database and its write-ahead log as they are when nothing else has them open', async () => {
		// A site stopped mid-request leaves committed rows in the write-ahead log.
		execFileSync( process.execPath, [
			'-e',
			`const { DatabaseSync } = require( 'node:sqlite' );
			const database = new DatabaseSync( ${ JSON.stringify( at( DATABASE ) ) } );
			database.exec( "PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; UPDATE wp_options SET option_value = 'Logged' WHERE option_name = 'blogname'" );
			process.exit( 0 );`,
		] );
		const files = () =>
			[ '', '-wal' ].map( ( suffix ) =>
				fs.readFileSync( at( DATABASE + suffix ) ).toString( 'hex' )
			);
		const before = files();
		const saved = state();

		const checkpoint = await saveCheckpoint( site, { kind: 'pull' } );

		expect( files() ).toEqual( before );
		query( "UPDATE wp_options SET option_value = 'Renamed' WHERE option_name = 'blogname'" );
		await restoreCheckpoint( site, checkpoint.id );
		expect( state() ).toEqual( saved );
	} );

	it( 'adds nothing when nothing changed, database included, and kilobytes for a small change to the database', async () => {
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
		const first = await saveCheckpoint( site, { kind: 'pull' } );

		let before = storeSize();
		expect( await saveCheckpoint( site, { kind: 'import' } ) ).toEqual( first );
		expect( await listCheckpoints( site.id ) ).toEqual( [ first ] );
		expect( storeSize() ).toBe( before );

		before = storeSize();
		query(
			`INSERT INTO wp_options VALUES ( 'new_option', 'value' );
			UPDATE wp_options SET option_value = 'Renamed' WHERE option_name = 'blogname';`
		);
		await saveCheckpoint( site, { kind: 'manual' } );
		expect( storeSize() - before ).toBeLessThan( 300 * 1024 );
	}, 30_000 );

	it( 'deletes a checkpoint, and all of a site’s checkpoints', async () => {
		const first = await saveCheckpoint( site, { kind: 'manual' } );
		const second = await saveCheckpoint( site, { kind: 'manual' } );

		await deleteCheckpoint( site.id, first.id );
		expect( await listCheckpoints( site.id ) ).toEqual( [ second ] );
		await expect( deleteCheckpoint( site.id, first.id ) ).rejects.toThrow(
			'Checkpoint not found.'
		);

		await deleteAllCheckpoints( site.id );
		expect( await listCheckpoints( site.id ) ).toEqual( [] );
	} );

	it( 'saves a "Before pull" checkpoint, none while automatic checkpoints are off, and stops the pull when it can’t', async () => {
		const logger = { reportStart: vi.fn(), reportSuccess: vi.fn() } as unknown as Logger< string >;
		const pulled = { ...site, name: 'Site', port: 8881, phpVersion: '8.3' };

		expect( await saveCheckpointBefore( pulled, 'pull', logger, 'save' ) ).toBe( true );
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
		expect( await saveCheckpointBefore( pulled, 'pull', logger, 'save' ) ).toBe( false );
		expect( logger.reportStart ).toHaveBeenCalledTimes( 2 );
	} );

	it( 'skips automatic checkpoints for a site they are off for', async () => {
		const configSite = { ...site, name: 'Site', port: 8881, phpVersion: '8.3' };
		expect( await hasAutomaticCheckpoints( configSite ) ).toBe( true );
		expect( await hasAutomaticCheckpoints( { ...configSite, checkpointsEnabled: false } ) ).toBe(
			false
		);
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
