/**
 * @vitest-environment node
 *
 * Real end-to-end tests for `studio checkpoint`: the built CLI saves and restores real sites, running
 * or switched to MySQL, and refuses a restore while another operation holds the site.
 *
 * Requires the CLI to be built first (`npm run cli:build`); the suite skips itself otherwise.
 * Tagged `e2e`, which the CLI E2E Tests job runs (see docs/testing.md).
 */
import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
	autoLoginCookie,
	CLI_MAIN,
	cleanupCliEnv,
	cliE2ePrerequisitesMet,
	getCliProcessEnv,
	readConfigFile,
	runCli,
	setupCliEnv,
	waitForSiteResponse,
	type CliEnv,
	type CliResult,
} from '../../site/tests/helpers/cli-e2e';

const BACKUP = path.resolve(
	import.meta.dirname,
	'..',
	'..',
	'..',
	'..',
	'..',
	'test-fixtures',
	'backups',
	'local-backup.zip'
);
const DATABASE = path.join( 'wp-content', 'database', '.ht.sqlite' );

type ListedCheckpoint = {
	id: string;
	createdAt: string;
	origin: { kind: string; name?: string };
	frees: number;
};

describe.skipIf( ! cliE2ePrerequisitesMet() )( 'CLI e2e: studio checkpoint', () => {
	let env: CliEnv;

	const cli = async ( ...args: string[] ) => {
		const result = await runCli( args, env );
		expect( result.code, result.stderr ).toBe( 0 );
		return result;
	};
	const list = async ( sitePath: string ) =>
		JSON.parse(
			( await cli( 'checkpoint', 'list', '--path', sitePath, '--format', 'json' ) ).stdout
		) as ListedCheckpoint[];
	const blogname = async ( sitePath: string ) =>
		( await cli( 'wp', 'option', 'get', 'blogname', '--path', sitePath ) ).stdout
			.trim()
			.split( '\n' )
			.at( -1 );
	const siteUrl = ( sitePath: string ) => {
		const site = readConfigFile( env ).sites.find( ( entry ) => entry.path === sitePath );
		return `http://localhost:${ String( site?.port ) }`;
	};
	const operation = ( sitePath: string ) =>
		(
			readConfigFile( env ).sites.find( ( entry ) => entry.path === sitePath ) as {
				operation?: { kind: string };
			}
		 ).operation?.kind;
	// The paths in the site folder, but the database's own, which a running site creates and removes.
	const folderPaths = ( sitePath: string ) =>
		fs
			.readdirSync( sitePath, { recursive: true } )
			.map( String )
			.filter( ( entry ) => ! entry.startsWith( `${ DATABASE }-` ) )
			.sort();
	const createSite = async ( dirName: string, start: boolean ) => {
		const sitePath = path.join( env.sitesDir, dirName );
		await cli(
			'site',
			'create',
			'--name',
			dirName,
			'--path',
			sitePath,
			'--wp',
			'latest',
			'--skip-browser',
			'--skip-log-details',
			...( start ? [] : [ '--no-start' ] )
		);
		return sitePath;
	};
	// Runs the CLI without waiting, so another command can start meanwhile.
	const startCli = ( args: string[] ) => {
		const child = spawn( process.execPath, [ CLI_MAIN, ...args ], {
			stdio: [ 'ignore', 'pipe', 'pipe' ],
			env: getCliProcessEnv( env ),
		} );
		let stdout = '';
		let stderr = '';
		child.stdout.on( 'data', ( chunk ) => ( stdout += chunk.toString() ) );
		child.stderr.on( 'data', ( chunk ) => ( stderr += chunk.toString() ) );
		return new Promise< CliResult >( ( resolve ) =>
			child.on( 'close', ( code ) => resolve( { code, stdout, stderr } ) )
		);
	};
	const waitForOperation = async ( sitePath: string, kind: string ) => {
		const deadline = Date.now() + 60_000;
		while ( operation( sitePath ) !== kind ) {
			if ( Date.now() > deadline ) {
				throw new Error( `The site never held a ${ kind } operation` );
			}
			await new Promise( ( resolve ) => setTimeout( resolve, 50 ) );
		}
	};

	beforeAll( () => {
		env = setupCliEnv();
	} );

	afterAll( async () => {
		await runCli( [ 'site', 'stop', '--all' ], env );
		cleanupCliEnv( env );
	}, 60_000 );

	it(
		'saves a running site while it serves pages and WP-CLI writes, adding nothing to its folder, and restores it to a working site',
		{ tags: [ 'e2e' ], timeout: 300_000 },
		async () => {
			const sitePath = await createSite( 'busy-site', true );
			await cli( 'wp', 'option', 'update', 'blogname', 'Before', '--path', sitePath );
			const pathsBefore = folderPaths( sitePath );

			let loading = true;
			const statuses: number[] = [];
			const pageLoads = ( async () => {
				while ( loading ) {
					statuses.push( ( await fetch( siteUrl( sitePath ) ) ).status );
				}
			} )();
			const [ created ] = await Promise.all( [
				cli( 'checkpoint', 'create', '--path', sitePath ),
				cli( 'wp', 'option', 'update', 'blogname', 'During', '--path', sitePath ),
			] );
			loading = false;
			await pageLoads;

			expect( created.code ).toBe( 0 );
			expect( statuses.length ).toBeGreaterThan( 0 );
			expect( statuses.every( ( status ) => status === 200 ) ).toBe( true );
			expect( folderPaths( sitePath ) ).toEqual( pathsBefore );

			const [ saved ] = await list( sitePath );
			await cli( 'wp', 'option', 'update', 'blogname', 'After', '--path', sitePath );
			await cli( 'checkpoint', 'restore', saved.id, '--path', sitePath );

			expect( [ 'Before', 'During' ] ).toContain( await blogname( sitePath ) );
			expect(
				( await waitForSiteResponse( siteUrl( sitePath ), { expectedStatus: 200 } ) ).status
			).toBe( 200 );
			const admin = await fetch( new URL( '/wp-admin/', siteUrl( sitePath ) ), {
				headers: { cookie: await autoLoginCookie( siteUrl( sitePath ) ) },
				redirect: 'manual',
			} );
			expect( admin.status ).toBe( 200 );
		}
	);

	it(
		'restores a running site and lists a "Before restore" checkpoint that undoes it, without prompting outside a terminal',
		{ tags: [ 'e2e' ], timeout: 300_000 },
		async () => {
			const sitePath = await createSite( 'restored-site', true );
			await cli( 'wp', 'option', 'update', 'blogname', 'First', '--path', sitePath );
			await cli( 'checkpoint', 'create', '--path', sitePath, '--name', 'Before redesign' );
			const [ named ] = await list( sitePath );
			expect( named.origin ).toEqual( { kind: 'manual', name: 'Before redesign' } );
			await cli( 'wp', 'option', 'update', 'blogname', 'Second', '--path', sitePath );

			await cli( 'checkpoint', 'restore', named.id, '--path', sitePath );

			expect( await blogname( sitePath ) ).toBe( 'First' );
			const page = await waitForSiteResponse( siteUrl( sitePath ), { expectedStatus: 200 } );
			expect( await page.text() ).toMatch( /<title>[^<]*First[^<]*<\/title>/ );
			const [ beforeRestore ] = await list( sitePath );
			expect( beforeRestore.origin ).toEqual( { kind: 'restore' } );

			await cli( 'checkpoint', 'restore', beforeRestore.id, '--path', sitePath );
			expect( await blogname( sitePath ) ).toBe( 'Second' );

			await cli( 'checkpoint', 'delete', named.id, '--path', sitePath );
			expect( ( await list( sitePath ) ).map( ( { id } ) => id ) ).not.toContain( named.id );
		}
	);

	it(
		'lists each checkpoint’s id, date, origin and what deleting it frees, under both command names',
		{ tags: [ 'e2e' ], timeout: 180_000 },
		async () => {
			const sitePath = await createSite( 'listed-site', false );
			await cli( 'checkpoint', 'create', '--path', sitePath );

			const listed = await list( sitePath );
			expect( listed ).toEqual( [
				{
					id: expect.stringMatching( /^[0-9a-f]{8}$/ ),
					createdAt: expect.any( String ),
					origin: { kind: 'manual' },
					frees: expect.any( Number ),
				},
			] );
			expect(
				( await cli( 'site', 'checkpoint', 'list', '--path', sitePath, '--format', 'json' ) ).stdout
			).toBe(
				( await cli( 'checkpoint', 'list', '--path', sitePath, '--format', 'json' ) ).stdout
			);
			expect( ( await cli( '--help' ) ).stdout ).toMatch( /studio checkpoint/ );
		}
	);

	it(
		'refuses a restore while an import holds the site, and an import while a restore does, naming each',
		{ tags: [ 'e2e' ], timeout: 300_000 },
		async () => {
			const sitePath = await createSite( 'contended-site', true );
			await cli( 'checkpoint', 'create', '--path', sitePath );
			const [ checkpoint ] = await list( sitePath );

			const importing = startCli( [ 'import', BACKUP, '--path', sitePath ] );
			await waitForOperation( sitePath, 'import' );
			const refusedRestore = await runCli(
				[ 'checkpoint', 'restore', checkpoint.id, '--path', sitePath ],
				env
			);
			expect( refusedRestore.code ).not.toBe( 0 );
			expect( refusedRestore.stderr ).toContain(
				'Cannot run a checkpoint restore: an import is already in progress for this site'
			);
			expect( ( await importing ).code ).toBe( 0 );

			const restoring = startCli( [ 'checkpoint', 'restore', checkpoint.id, '--path', sitePath ] );
			await waitForOperation( sitePath, 'restore' );
			const refusedImport = await runCli( [ 'import', BACKUP, '--path', sitePath ], env );
			expect( refusedImport.code ).not.toBe( 0 );
			expect( refusedImport.stderr ).toContain(
				'Cannot run an import: a checkpoint restore is already in progress for this site'
			);
			expect( ( await restoring ).code ).toBe( 0 );
		}
	);

	it(
		'saves nothing for a site switched to MySQL, and keeps its checkpoints listed and deletable but not restorable',
		{ tags: [ 'e2e' ], timeout: 300_000 },
		async () => {
			const sitePath = await createSite( 'mysql-site', false );
			await cli( 'checkpoint', 'create', '--path', sitePath );
			fs.writeFileSync( path.join( sitePath, 'wp-content', 'notes.txt' ), 'A change' );
			await cli( 'checkpoint', 'create', '--path', sitePath );
			const [ latest, earliest ] = await list( sitePath );
			// The FAQ's steps for running a site on MySQL.
			for ( const sqlite of [
				'wp-content/db.php',
				DATABASE,
				'wp-content/mu-plugins/sqlite-database-integration',
			] ) {
				fs.rmSync( path.join( sitePath, sqlite ), { recursive: true, force: true } );
			}
			const pathsBefore = folderPaths( sitePath );

			const create = await runCli( [ 'checkpoint', 'create', '--path', sitePath ], env );
			expect( create.code ).not.toBe( 0 );
			expect( create.stderr ).toContain( 'Checkpoints aren’t supported for MySQL sites yet.' );
			const restore = await runCli(
				[ 'checkpoint', 'restore', earliest.id, '--path', sitePath ],
				env
			);
			expect( restore.code ).not.toBe( 0 );
			expect( restore.stderr ).toContain( 'Checkpoints aren’t supported for MySQL sites yet.' );
			expect( folderPaths( sitePath ) ).toEqual( pathsBefore );

			await cli( 'checkpoint', 'delete', latest.id, '--path', sitePath );
			expect( ( await list( sitePath ) ).map( ( { id } ) => id ) ).toEqual( [ earliest.id ] );

			// The import goes as it does without checkpoints; it just saves none first.
			const imported = await runCli( [ 'import', BACKUP, '--path', sitePath ], env );
			expect( imported.stderr ).not.toMatch( /checkpoint/i );
			expect( ( await list( sitePath ) ).map( ( { id } ) => id ) ).toEqual( [ earliest.id ] );
		}
	);
} );
