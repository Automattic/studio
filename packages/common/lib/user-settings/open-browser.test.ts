import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readConfig } from '@studio/common/lib/config/store';
import { discoverBrowsers } from './discover-browsers';
import { getBrowserPath, openSiteInBrowser } from './open-browser';

vi.mock( 'node:child_process', () => ( { spawn: vi.fn() } ) );
vi.mock( '@studio/common/lib/config/store', () => ( { readConfig: vi.fn() } ) );
vi.mock( './discover-browsers', () => ( { discoverBrowsers: vi.fn( async () => [] ) } ) );
vi.mock( 'node:fs', () => ( {
	default: {
		existsSync: vi.fn( () => true ),
		statSync: () => ( { isFile: () => true } ),
		accessSync: () => {},
		constants: { X_OK: 1 },
	},
} ) );

const preferBrowser = ( preferredBrowser: string | undefined ) =>
	vi.mocked( readConfig ).mockResolvedValue( { preferences: { preferredBrowser } } as never );

afterEach( () => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
} );

describe( 'site browser selection', () => {
	it( 'uses the system browser when unset or unknown', async () => {
		const fallback = vi.fn();
		for ( const preferredBrowser of [ undefined, 'unknown' ] ) {
			preferBrowser( preferredBrowser );
			await openSiteInBrowser( 'https://example.test/wp-admin/', fallback );
		}
		expect( fallback ).toHaveBeenCalledTimes( 2 );
	} );
	it( 'opens the selected macOS browser without shell interpolation', async () => {
		vi.spyOn( process, 'platform', 'get' ).mockReturnValue( 'darwin' );
		preferBrowser( 'librewolf' );
		const child = Object.assign( new EventEmitter(), { unref: vi.fn() } );
		vi.mocked( spawn ).mockImplementation( () => {
			queueMicrotask( () => {
				child.emit( 'spawn' );
				child.emit( 'exit', 0 );
			} );
			return child as never;
		} );
		const fallback = vi.fn();
		await openSiteInBrowser( 'https://example.test/?x=a&y=b', fallback );
		expect( spawn ).toHaveBeenCalledWith(
			'open',
			[ '-a', path.join( '/Applications', 'LibreWolf.app' ), 'https://example.test/?x=a&y=b' ],
			{ detached: true, stdio: 'ignore' }
		);
		expect( fallback ).not.toHaveBeenCalled();
	} );
	it( 'rejects non-web protocols', async () => {
		await expect( openSiteInBrowser( 'file:///etc/passwd', vi.fn() ) ).rejects.toThrow(
			'Unsupported browser URL'
		);
	} );
	it.each( [ 'win32', 'linux' ] as const )(
		'launches the selected browser on %s',
		async ( platform ) => {
			vi.spyOn( process, 'platform', 'get' ).mockReturnValue( platform );
			vi.stubEnv( 'ProgramFiles', 'C:\\Program Files' );
			vi.stubEnv( 'PATH', '/usr/bin' );
			preferBrowser( 'librewolf' );
			const child = Object.assign( new EventEmitter(), { unref: vi.fn() } );
			vi.mocked( spawn ).mockImplementation( () => {
				queueMicrotask( () => child.emit( 'spawn' ) );
				return child as never;
			} );
			await openSiteInBrowser( 'https://example.test/?x=a&y=b', vi.fn() );
			expect( spawn ).toHaveBeenCalledWith(
				platform === 'win32'
					? 'C:\\Program Files\\LibreWolf\\librewolf.exe'
					: path.join( '/usr/bin', 'librewolf' ),
				[ 'https://example.test/?x=a&y=b' ],
				{ detached: true, stdio: 'ignore' }
			);
			expect( child.unref ).toHaveBeenCalled();
		}
	);
	it( 'opens a browser found through the OS with its own launch', async () => {
		vi.spyOn( process, 'platform', 'get' ).mockReturnValue( 'darwin' );
		preferBrowser( 'app:org.example.orbit' );
		vi.mocked( discoverBrowsers ).mockResolvedValue( [
			{
				id: 'app:org.example.orbit',
				name: 'Orbit',
				launch: { file: 'open', args: [ '-b', 'org.example.orbit' ] },
			},
		] );
		const child = Object.assign( new EventEmitter(), { unref: vi.fn() } );
		vi.mocked( spawn ).mockImplementation( () => {
			queueMicrotask( () => child.emit( 'exit', 0 ) );
			return child as never;
		} );
		await openSiteInBrowser( 'https://example.test/', vi.fn() );
		expect( spawn ).toHaveBeenCalledWith(
			'open',
			[ '-b', 'org.example.orbit', 'https://example.test/' ],
			{ detached: true, stdio: 'ignore' }
		);
	} );
	it( 'reports a browser found through the OS that is gone', async () => {
		preferBrowser( 'app:org.example.orbit' );
		vi.mocked( discoverBrowsers ).mockResolvedValue( [] );
		const fallback = vi.fn();
		await expect( openSiteInBrowser( 'https://example.test/', fallback ) ).rejects.toThrow(
			'no longer installed'
		);
		expect( fallback ).not.toHaveBeenCalled();
	} );
	it( 'reports a selected browser that is no longer installed', async () => {
		vi.spyOn( process, 'platform', 'get' ).mockReturnValue( 'darwin' );
		vi.mocked( fs.existsSync ).mockReturnValue( false );
		preferBrowser( 'chrome' );
		const fallback = vi.fn();
		await expect( openSiteInBrowser( 'https://example.test/', fallback ) ).rejects.toThrow(
			'Google Chrome is no longer installed'
		);
		expect( fallback ).not.toHaveBeenCalled();
	} );
} );

it.each( [
	'C:\\Program Files\\Opera\\launcher.exe',
	'C:\\Users\\person\\AppData\\Local\\Programs\\Opera\\launcher.exe',
] )( 'detects Opera at %s', ( executable ) => {
	vi.spyOn( process, 'platform', 'get' ).mockReturnValue( 'win32' );
	vi.stubEnv( 'ProgramFiles', 'C:\\Program Files' );
	vi.stubEnv( 'LOCALAPPDATA', 'C:\\Users\\person\\AppData\\Local' );
	vi.mocked( fs.existsSync ).mockImplementation( ( file ) => file === executable );
	expect( getBrowserPath( 'opera' ) ).toBe( executable );
} );
