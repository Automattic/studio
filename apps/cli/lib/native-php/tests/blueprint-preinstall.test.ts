/**
 * @vitest-environment node
 */
import fs from 'node:fs';
import http from 'node:http';
import { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { buffer } from 'node:stream/consumers';
import { ZipArchive } from 'archiver';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
	applyPreinstalledPackages,
	preinstallWpOrgPackages,
	whilePreinstallingWpOrgPackages,
} from 'cli/lib/native-php/blueprint-preinstall';

async function zipOf( files: Record< string, string > ): Promise< Buffer > {
	const archive = new ZipArchive();
	for ( const [ name, contents ] of Object.entries( files ) ) {
		archive.append( contents, { name } );
	}
	void archive.finalize();
	return buffer( archive );
}

// A stand-in for downloads.wordpress.org: `<slug>.latest-stable.zip` redirects to the zip of
// the release in `releases`.
const releases: Record< string, { version?: string; zip: Buffer; modified?: string } > = {};
const requests: string[] = [];
const server = http.createServer( ( req, res ) => {
	requests.push( `${ req.method } ${ req.url }` );
	const latest = req.url?.match( /^\/(plugin|theme)\/([\w-]+)\.latest-stable\.zip$/ );
	const release = latest && releases[ `${ latest[ 1 ] }/${ latest[ 2 ] }` ];
	if ( latest && release ) {
		const version = release.version ? `.${ release.version }` : '';
		res.writeHead( 302, { Location: `/${ latest[ 1 ] }/${ latest[ 2 ] }${ version }.zip` } );
		res.end();
		return;
	}
	const versioned = req.url?.match( /^\/(plugin|theme)\/([\w-]+?)(\.[\d.]+)?\.zip$/ );
	const served = versioned && releases[ `${ versioned[ 1 ] }/${ versioned[ 2 ] }` ];
	if ( served ) {
		res.writeHead( 200, {
			'Content-Length': served.zip.length,
			...( served.modified && { 'Last-Modified': served.modified } ),
		} );
		res.end( req.method === 'HEAD' ? undefined : served.zip );
		return;
	}
	res.writeHead( 404 ).end();
} );

let baseUrl = '';
let sitePath = '';
let cacheDirectory = '';
let workDirectory = '';

beforeAll( async () => {
	await new Promise< void >( ( resolve ) => server.listen( 0, '127.0.0.1', resolve ) );
	baseUrl = `http://127.0.0.1:${ ( server.address() as AddressInfo ).port }`;
} );

afterAll( () => {
	server.closeAllConnections();
	server.close();
} );

beforeEach( async () => {
	workDirectory = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-preinstall-test-' ) );
	sitePath = path.join( workDirectory, 'site' );
	cacheDirectory = path.join( workDirectory, 'cache' );
	fs.mkdirSync( path.join( sitePath, 'wp-content', 'plugins' ), { recursive: true } );
	fs.mkdirSync( path.join( sitePath, 'wp-content', 'themes' ), { recursive: true } );
	requests.length = 0;
	for ( const key of Object.keys( releases ) ) {
		delete releases[ key ];
	}
	releases[ 'plugin/forms' ] = {
		version: '1.2.0',
		zip: await zipOf( { 'forms/forms.php': '<?php // Plugin Name: Forms 1.2.0' } ),
	};
	releases[ 'theme/paper' ] = {
		version: '3.0',
		zip: await zipOf( { 'paper/style.css': '/* Theme Name: Paper */' } ),
	};
} );

afterEach( () => {
	fs.rmSync( workDirectory, { recursive: true, force: true } );
} );

const preinstall = ( contents: Record< string, unknown > ) =>
	preinstallWpOrgPackages( sitePath, contents, { cacheDirectory, baseUrl } );

const pluginStep = ( slug: string, options?: Record< string, unknown > ) => ( {
	step: 'installPlugin',
	pluginData: { resource: 'wordpress.org/plugins', slug },
	...( options && { options } ),
} );
const themeStep = ( slug: string, options?: Record< string, unknown > ) => ( {
	step: 'installTheme',
	themeData: { resource: 'wordpress.org/themes', slug },
	...( options && { options } ),
} );

const readPlugin = () =>
	fs.readFileSync( path.join( sitePath, 'wp-content', 'plugins', 'forms', 'forms.php' ), 'utf8' );

// Makes the cached zips old enough for WordPress.org to be asked for the latest release again.
function expireCache() {
	const longAgo = new Date( Date.now() - 2 * 60 * 60 * 1000 );
	for ( const file of fs.readdirSync( cacheDirectory, { recursive: true, encoding: 'utf8' } ) ) {
		if ( file.endsWith( '.zip' ) ) {
			fs.utimesSync( path.join( cacheDirectory, file ), longAgo, longAgo );
		}
	}
}

describe( 'installing a Blueprint’s WordPress.org packages', () => {
	it( 'puts plugins and themes in the site and leaves only their activation in the Blueprint', async () => {
		const setOptions = { step: 'setSiteOptions', options: { blogname: 'Shop' } };
		const contents: Record< string, unknown > = {
			steps: [
				setOptions,
				themeStep( 'paper', { activate: true } ),
				pluginStep( 'forms' ),
				pluginStep( 'forms', { activate: false } ),
				themeStep( 'paper' ),
			],
		};

		applyPreinstalledPackages( contents, await preinstall( contents ) );

		expect( readPlugin() ).toContain( 'Forms 1.2.0' );
		expect( fs.existsSync( path.join( sitePath, 'wp-content/themes/paper/style.css' ) ) ).toBe(
			true
		);
		// Nothing is left behind next to the installed folders.
		expect( fs.readdirSync( path.join( sitePath, 'wp-content', 'plugins' ) ) ).toEqual( [
			'forms',
		] );
		const steps = contents.steps as Record< string, string >[];
		expect( steps ).toHaveLength( 3 );
		expect( steps[ 0 ] ).toBe( setOptions );
		expect( steps[ 1 ] ).toEqual( { step: 'activateTheme', themeFolderName: 'paper' } );
		expect( steps[ 2 ].step ).toBe( 'runPHP' );
		expect( steps[ 2 ].code ).toContain( `get_plugins( '/forms' )` );
	} );

	it( 'replaces a copy of the plugin the site already has', async () => {
		const existing = path.join( sitePath, 'wp-content', 'plugins', 'forms' );
		fs.mkdirSync( existing );
		fs.writeFileSync( path.join( existing, 'old.php' ), '<?php' );

		await preinstall( { steps: [ pluginStep( 'forms' ) ] } );

		expect( fs.readdirSync( existing ) ).toEqual( [ 'forms.php' ] );
	} );

	it( 'moves the plugins shorthand to the steps only when it installed all of them', async () => {
		const all: Record< string, unknown > = {
			plugins: [ 'forms' ],
			steps: [ themeStep( 'paper' ) ],
		};
		applyPreinstalledPackages( all, await preinstall( all ) );
		expect( all.plugins ).toBeUndefined();
		expect( ( all.steps as Record< string, string >[] ).map( ( step ) => step.step ) ).toEqual( [
			'runPHP',
		] );

		const some: Record< string, unknown > = {
			plugins: [ 'forms', 'https://example.com/other.zip' ],
		};
		applyPreinstalledPackages( some, await preinstall( some ) );
		expect( some.plugins ).toEqual( [ 'forms', 'https://example.com/other.zip' ] );
		expect( some.steps ).toBeUndefined();
	} );

	it( 'leaves to the runner what it cannot install or would install differently', async () => {
		const steps = [
			pluginStep( 'not-on-wordpress-org' ),
			pluginStep( 'forms', { targetFolderName: 'my-forms' } ),
			themeStep( 'paper', { importStarterContent: true } ),
			{ step: 'installPlugin', pluginData: { resource: 'url', url: `${ baseUrl }/x.zip` } },
		];
		const contents: Record< string, unknown > = { steps: [ ...steps ] };

		applyPreinstalledPackages( contents, await preinstall( contents ) );

		expect( contents.steps ).toEqual( steps );
	} );

	it( 'creates the next site without a connection', async () => {
		await preinstall( { steps: [ pluginStep( 'forms' ) ] } );
		fs.rmSync( path.join( sitePath, 'wp-content', 'plugins', 'forms' ), { recursive: true } );
		requests.length = 0;

		const installed = await preinstall( { steps: [ pluginStep( 'forms' ) ] } );

		expect( requests ).toEqual( [] );
		expect( installed.get( 'plugin:forms' ) ).toBe( 'forms' );
		expect( readPlugin() ).toContain( 'Forms 1.2.0' );
	} );

	it( 'downloads a release that came out since, and keeps only that one', async () => {
		await preinstall( { steps: [ pluginStep( 'forms' ) ] } );
		expireCache();

		// Still the latest release: asked, but not downloaded again.
		requests.length = 0;
		await preinstall( { steps: [ pluginStep( 'forms' ) ] } );
		expect( requests ).toEqual( [ 'HEAD /plugin/forms.latest-stable.zip' ] );

		expireCache();
		releases[ 'plugin/forms' ] = {
			version: '1.3.0',
			zip: await zipOf( { 'forms/forms.php': '<?php // Plugin Name: Forms 1.3.0' } ),
		};
		await preinstall( { steps: [ pluginStep( 'forms' ) ] } );

		expect( readPlugin() ).toContain( 'Forms 1.3.0' );
		expect( fs.readdirSync( path.join( cacheDirectory, 'plugins', 'forms' ) ) ).toEqual( [
			'forms.1.3.0.zip',
		] );
	} );

	it( 'notices a new release of a plugin whose zip keeps one name', async () => {
		const trunk = ( text: string, modified: string ) => ( {
			zip: { 'grid/grid.php': `<?php // Plugin Name: Grid ${ text }` },
			modified,
		} );
		const first = trunk( 'first', 'Tue, 11 Jul 2023 16:53:10 GMT' );
		releases[ 'plugin/grid' ] = { zip: await zipOf( first.zip ), modified: first.modified };
		const readGrid = () =>
			fs.readFileSync( path.join( sitePath, 'wp-content/plugins/grid/grid.php' ), 'utf8' );

		await preinstall( { steps: [ pluginStep( 'grid' ) ] } );
		expireCache();
		requests.length = 0;
		await preinstall( { steps: [ pluginStep( 'grid' ) ] } );
		expect( requests.filter( ( request ) => request.startsWith( 'GET' ) ) ).toEqual( [] );

		expireCache();
		const second = trunk( 'second', 'Wed, 12 Jul 2023 10:00:00 GMT' );
		releases[ 'plugin/grid' ] = { zip: await zipOf( second.zip ), modified: second.modified };
		await preinstall( { steps: [ pluginStep( 'grid' ) ] } );

		expect( readGrid() ).toContain( 'Grid second' );
		expect( fs.readdirSync( path.join( cacheDirectory, 'plugins', 'grid' ) ) ).toHaveLength( 1 );
	} );

	it( 'waits for a download of the same release that another process started', async () => {
		const directory = path.join( cacheDirectory, 'plugins', 'forms' );
		fs.mkdirSync( directory, { recursive: true } );
		const partial = path.join( directory, 'forms.1.2.0.zip.partial-999-other' );
		fs.writeFileSync( partial, 'half' );
		setTimeout( () => {
			fs.writeFileSync( partial, releases[ 'plugin/forms' ].zip );
			fs.renameSync( partial, path.join( directory, 'forms.1.2.0.zip' ) );
		}, 400 );

		await preinstall( { steps: [ pluginStep( 'forms' ) ] } );

		expect( requests ).toEqual( [ 'HEAD /plugin/forms.latest-stable.zip' ] );
		expect( readPlugin() ).toContain( 'Forms 1.2.0' );
	} );

	it( 'waits for a download of the same release that another process started', async () => {
		const directory = path.join( cacheDirectory, 'plugins', 'forms' );
		fs.mkdirSync( directory, { recursive: true } );
		const partial = path.join( directory, 'forms.1.2.0.zip.partial-999-other' );
		fs.writeFileSync( partial, 'half' );
		setTimeout( () => {
			fs.writeFileSync( partial, releases[ 'plugin/forms' ].zip );
			fs.renameSync( partial, path.join( directory, 'forms.1.2.0.zip' ) );
		}, 400 );

		await preinstall( { steps: [ pluginStep( 'forms' ) ] } );

		expect( requests ).toEqual( [ 'HEAD /plugin/forms.latest-stable.zip' ] );
		expect( readPlugin() ).toContain( 'Forms 1.2.0' );
	} );

	it( 'falls back to the release it has when WordPress.org cannot be reached', async () => {
		await preinstall( { steps: [ pluginStep( 'forms' ) ] } );
		expireCache();

		const installed = await preinstallWpOrgPackages(
			sitePath,
			{ steps: [ pluginStep( 'forms' ) ] },
			{ cacheDirectory, baseUrl: 'http://127.0.0.1:1' }
		);

		expect( installed.get( 'plugin:forms' ) ).toBe( 'forms' );
	} );

	it( 'keeps the Blueprint as it was, and stops installing, when setting WordPress up fails', async () => {
		const contents: Record< string, unknown > = { steps: [ pluginStep( 'forms' ) ] };
		const original = structuredClone( contents );

		await expect(
			whilePreinstallingWpOrgPackages( sitePath, contents, { cacheDirectory, baseUrl }, () =>
				Promise.reject( new Error( 'WordPress install failed' ) )
			)
		).rejects.toThrow( 'WordPress install failed' );

		expect( contents ).toEqual( original );
		// The caller removes the site's folder next, so nothing may still be writing to it.
		const plugins = fs.readdirSync( path.join( sitePath, 'wp-content', 'plugins' ) );
		expect( plugins.filter( ( name ) => name.startsWith( '.studio-' ) ) ).toEqual( [] );
	} );
} );
