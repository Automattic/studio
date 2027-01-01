import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as config from '@studio/common/lib/config/store';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { startLocalServer, type LocalServer } from '../index';
import * as openInOs from '../open-in-os';

let server: LocalServer;
let root: string;
let folder: string;

beforeEach( async () => {
	root = await mkdtemp( path.join( os.tmpdir(), 'studio-site-lookup-' ) );
	vi.stubEnv( 'DEV_CONFIG_DIR', path.join( root, 'config' ) );
	folder = path.join( root, 'My site' );
	await config.updateConfig( ( settings ) => {
		settings.sites = [ { id: 'one', name: 'Blog', path: folder, port: 8881, phpVersion: '8.3' } ];
		settings.preferences.preferredEditor = 'vscode';
	} );
	server = await startLocalServer( {
		cliBinary: path.join( root, 'test-cli.mjs' ),
		sessionsRoot: path.join( root, 'sessions' ),
		sitesRoot: path.join( root, 'sites' ),
		port: 0,
	} );
} );

afterEach( async () => {
	vi.restoreAllMocks();
	await server.close();
	vi.unstubAllEnvs();
	await rm( root, { recursive: true, force: true } );
} );

function post( route: string, body: Record< string, string > = {} ) {
	return fetch( `${ server.url }/api/${ route }`, {
		method: 'POST',
		headers: { 'Content-Type': 'application/json' },
		body: JSON.stringify( body ),
	} );
}

it( 'binds a new chat to the current site name and path, without a CLI', async () => {
	const create = () =>
		post( 'sessions', { siteId: 'one' } ).then( ( response ) => response.json() );
	expect( await create() ).toMatchObject( {
		ownerSiteId: 'one',
		ownerSiteName: 'Blog',
		ownerSitePath: folder,
	} );
	const moved = path.join( root, 'Moved' );
	await config.updateConfig( ( settings ) => {
		Object.assign( settings.sites[ 0 ], { name: 'Renamed', path: moved } );
	} );
	expect( await create() ).toMatchObject( {
		ownerSiteId: 'one',
		ownerSiteName: 'Renamed',
		ownerSitePath: moved,
	} );
} );

it( 'checks both assigned names and occupied folders', async () => {
	const occupied = path.join( root, 'sites', 'blog-2' );
	await mkdir( occupied, { recursive: true } );
	await writeFile( path.join( occupied, 'index.php' ), '' );
	const response = await fetch( `${ server.url }/api/site-defaults/name?base=Blog` );
	expect( await response.json() ).toEqual( { name: 'Blog 3' } );
} );

it( 'does not suggest a taken name or create an unbound chat when settings cannot be read', async () => {
	const read = vi.spyOn( config, 'readConfig' );
	read.mockRejectedValueOnce( new config.ConfigTooNewError( 999 ) );
	const response = await fetch( `${ server.url }/api/site-defaults/name?base=Blog` );
	expect( response.status ).toBe( 500 );
	read.mockRejectedValueOnce( new config.ConfigTooNewError( 999 ) );
	expect( ( await post( 'sessions', { siteId: 'one' } ) ).status ).toBe( 500 );
	read.mockRestore();
	expect( await ( await fetch( `${ server.url }/api/sessions` ) ).json() ).toEqual( [] );
} );

it( 'uses the saved path and preferred editor for local launches', async () => {
	const open = vi.spyOn( openInOs, 'openPath' ).mockResolvedValue();
	const editor = vi.spyOn( openInOs, 'openInEditor' ).mockResolvedValue();
	const terminal = vi.spyOn( openInOs, 'openInTerminal' ).mockResolvedValue();
	expect( ( await post( 'sites/one/open-folder' ) ).status ).toBe( 204 );
	expect( open ).toHaveBeenCalledWith( folder );
	expect( ( await post( 'sites/one/open-in-editor' ) ).status ).toBe( 204 );
	expect( editor ).toHaveBeenCalledWith( 'vscode', folder );
	expect( ( await post( 'sites/one/open-in-terminal', { terminal: 'unsupported' } ) ).status ).toBe(
		204
	);
	expect( terminal ).toHaveBeenCalledWith( 'terminal', folder );
} );

it( 'distinguishes a missing site from a failed launch', async () => {
	const open = vi.spyOn( openInOs, 'openPath' ).mockRejectedValue( new Error( 'Launch failed' ) );
	expect( ( await post( 'sites/unknown/open-folder' ) ).status ).toBe( 404 );
	expect( open ).not.toHaveBeenCalled();
	const response = await post( 'sites/one/open-folder' );
	expect( response.status ).toBe( 500 );
	expect( await response.json() ).toEqual( { error: 'Launch failed' } );
} );

it( 'still creates an unbound chat when the requested site no longer exists', async () => {
	const response = await post( 'sessions', { siteId: 'deleted' } );
	expect( response.status ).toBe( 200 );
	expect( await response.json() ).not.toHaveProperty( 'ownerSiteId' );
} );

it( 'passes the stored path to the CLI preview command', async () => {
	await writeFile(
		path.join( root, 'test-cli.mjs' ),
		`const [ command, action, flag, directory ] = process.argv.slice( 2 );
		if ( command === 'preview' && action === 'create' && flag === '--path' && directory === ${ JSON.stringify(
			folder
		) } ) {
			process.send( { action: 'result', value: { url: 'https://preview.example' } } );
		}`
	);
	const response = await post( 'sites/one/preview' );
	expect( await response.json() ).toEqual( { url: 'https://preview.example', cancelled: false } );
} );
