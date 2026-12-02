/**
 * @vitest-environment node
 */
import fs from 'node:fs';
import { vi } from 'vitest';
import type { MacApp } from '../user-settings/mac-apps';

const { readMacAppsMock, discoverBrowsersMock } = vi.hoisted( () => ( {
	readMacAppsMock: vi.fn(),
	discoverBrowsersMock: vi.fn(),
} ) );

vi.mock( '../user-settings/mac-apps', () => ( { readMacApps: readMacAppsMock } ) );
vi.mock( '../user-settings/default-browser', () => ( { detectDefaultBrowser: vi.fn() } ) );
vi.mock( '../user-settings/discover-browsers', async ( importOriginal ) => ( {
	...( await importOriginal< typeof import('../user-settings/discover-browsers') >() ),
	discoverBrowsers: discoverBrowsersMock,
} ) );

vi.mock( 'node:fs', () => {
	const constants = { X_OK: 1 };
	const fns = {
		existsSync: vi.fn(),
		readdirSync: vi.fn(),
		statSync: vi.fn(),
		accessSync: vi.fn(),
	};
	return { default: { ...fns, constants }, ...fns, constants };
} );

const originalPlatform = process.platform;
let mockPaths: string[] = [];

function setPlatform( platform: NodeJS.Platform ) {
	Object.defineProperty( process, 'platform', { value: platform, configurable: true } );
}

function macApp( bundleId: string, appPath: string, name = '' ): MacApp {
	return { bundleId, name, path: appPath };
}

async function load() {
	vi.resetModules();
	return import( '../user-settings/installed-apps' );
}

beforeEach( () => {
	vi.resetAllMocks();
	mockPaths = [];
	discoverBrowsersMock.mockResolvedValue( [] );
	readMacAppsMock.mockResolvedValue( { apps: [], browsers: [] } );
	vi.mocked( fs.readdirSync ).mockReturnValue( [] );
	const isMocked = ( testPath: unknown ) =>
		mockPaths
			.map( ( p ) => p.replace( /\\/g, '/' ) )
			.includes( String( testPath ).replace( /\\/g, '/' ) );
	vi.mocked( fs.existsSync ).mockImplementation( isMocked );
	vi.mocked( fs.statSync ).mockImplementation( ( ( testPath: unknown ) => {
		if ( ! isMocked( testPath ) ) {
			throw Object.assign( new Error( 'ENOENT' ), { code: 'ENOENT' } );
		}
		return { isFile: () => true } as unknown as fs.Stats;
	} ) as typeof fs.statSync );
	vi.mocked( fs.accessSync ).mockImplementation( ( testPath: unknown ) => {
		if ( ! isMocked( testPath ) ) {
			throw Object.assign( new Error( 'EACCES' ), { code: 'EACCES' } );
		}
	} );
} );

afterEach( () => {
	setPlatform( originalPlatform );
} );

describe( 'on macOS', () => {
	beforeEach( () => setPlatform( 'darwin' ) );

	it( 'finds an editor by bundle ID wherever Launch Services has it', async () => {
		readMacAppsMock.mockResolvedValue( {
			apps: [ macApp( 'com.microsoft.VSCode', '/Users/me/Tools/Visual Studio Code.app' ) ],
			browsers: [],
		} );
		const { isInstalled } = await load();
		expect( await isInstalled( 'vscode' ) ).toBe( true );
		expect( await isInstalled( 'zed' ) ).toBe( false );
	} );

	it( 'counts any edition of an editor', async () => {
		readMacAppsMock.mockResolvedValue( {
			apps: [ macApp( 'com.jetbrains.intellij.ce', '/Applications/IntelliJ IDEA CE.app' ) ],
			browsers: [],
		} );
		const { detectInstalledApps } = await load();
		expect( ( await detectInstalledApps() ).intellij ).toBe( true );
	} );

	it( 'finds terminals by bundle ID and always has the system one', async () => {
		readMacAppsMock.mockResolvedValue( {
			apps: [ macApp( 'net.kovidgoyal.kitty', '/Applications/kitty.app' ) ],
			browsers: [],
		} );
		const { detectInstalledApps } = await load();
		const apps = await detectInstalledApps();
		expect( apps.kitty ).toBe( true );
		expect( apps.iterm ).toBe( false );
		expect( apps.terminal ).toBe( true );
	} );

	it( 'finds cmux and Herdr by bundle ID', async () => {
		readMacAppsMock.mockResolvedValue( {
			apps: [
				macApp( 'com.cmuxterm.app', '/Applications/cmux.app' ),
				macApp( 'dev.herdr.app', '/Applications/Herdr.app' ),
			],
			browsers: [],
		} );
		const { detectInstalledApps } = await load();
		const apps = await detectInstalledApps();
		expect( apps.cmux ).toBe( true );
		expect( apps.herdr ).toBe( true );
	} );

	it( 'finds nothing when Launch Services can’t be asked', async () => {
		readMacAppsMock.mockRejectedValue( new Error( 'osascript failed' ) );
		const { isInstalled } = await load();
		expect( await isInstalled( 'vscode' ) ).toBe( false );
	} );

	it( 'lists every browser the OS found, and known ones only found on disk', async () => {
		mockPaths = [ '/Applications/Firefox.app' ];
		discoverBrowsersMock.mockResolvedValue( [
			{ id: 'app:org.example.orbit', name: 'Orbit', launch: { file: 'open', args: [] } },
			{ id: 'safari', name: 'Safari', launch: { file: 'open', args: [] } },
		] );
		const { detectInstalledApps } = await load();
		const apps = await detectInstalledApps();
		expect( apps.browsers ).toEqual( [
			{ id: 'firefox', name: 'Firefox' },
			{ id: 'app:org.example.orbit', name: 'Orbit' },
			{ id: 'safari', name: 'Safari' },
		] );
		expect( apps.safari ).toBe( true );
		expect( apps.firefox ).toBe( true );
		expect( apps.chrome ).toBe( false );
	} );
} );

describe( 'on Windows', () => {
	beforeEach( () => {
		setPlatform( 'win32' );
		vi.stubEnv( 'PROGRAMFILES', 'D:\\Program Files' );
		vi.stubEnv( 'LOCALAPPDATA', 'C:\\Users\\Test\\AppData\\Local' );
	} );

	afterEach( () => {
		vi.unstubAllEnvs();
	} );

	it( 'finds an editor’s executable in Local Programs', async () => {
		mockPaths = [ 'C:\\Users\\Test\\AppData\\Local\\Programs\\Microsoft VS Code\\code.exe' ];
		const { isInstalled } = await load();
		expect( await isInstalled( 'vscode' ) ).toBe( true );
	} );

	it( 'finds a JetBrains IDE in a versioned folder', async () => {
		mockPaths = [ 'D:\\Program Files\\JetBrains\\PhpStorm 2025.1\\bin\\phpstorm64.exe' ];
		vi.mocked( fs.readdirSync ).mockReturnValue( [
			'PhpStorm 2025.1',
			'WebStorm 2025.1',
		] as unknown as ReturnType< typeof fs.readdirSync > );
		const { isInstalled } = await load();
		expect( await isInstalled( 'phpstorm' ) ).toBe( true );
		expect( await isInstalled( 'intellij' ) ).toBe( false );
	} );

	it( 'finds Windows Terminal, and no terminal meant for another platform', async () => {
		mockPaths = [ 'C:\\Users\\Test\\AppData\\Local\\Microsoft\\WindowsApps\\wt.exe' ];
		const { detectInstalledApps } = await load();
		const apps = await detectInstalledApps();
		expect( apps[ 'windows-terminal' ] ).toBe( true );
		expect( apps.kitty ).toBe( false );
	} );
} );

describe( 'on Linux', () => {
	const originalPath = process.env.PATH;

	beforeEach( () => {
		setPlatform( 'linux' );
		process.env.PATH = '/usr/bin:/home/me/.local/bin';
	} );

	afterEach( () => {
		process.env.PATH = originalPath;
	} );

	it( 'finds editors and terminals on $PATH', async () => {
		mockPaths = [ '/home/me/.local/bin/zed', '/usr/bin/wezterm' ];
		const { detectInstalledApps } = await load();
		const apps = await detectInstalledApps();
		expect( apps.zed ).toBe( true );
		expect( apps.wezterm ).toBe( true );
		expect( apps.vscode ).toBe( false );
	} );

	it( 'ignores a non-executable file on $PATH', async () => {
		mockPaths = [ '/usr/bin/code' ];
		vi.mocked( fs.accessSync ).mockImplementation( () => {
			throw Object.assign( new Error( 'EACCES' ), { code: 'EACCES' } );
		} );
		const { isInstalled } = await load();
		expect( await isInstalled( 'vscode' ) ).toBe( false );
	} );
} );
