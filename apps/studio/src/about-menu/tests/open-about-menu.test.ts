/**
 * @vitest-environment node
 */
import { BrowserWindow } from 'electron';
import { vi } from 'vitest';
import { escapeSingleQuotes, openAboutWindow } from 'src/about-menu/open-about-menu';
import { getExistingMainWindow } from 'src/main-window';

vi.mock( 'src/main-window', () => ( { getExistingMainWindow: vi.fn() } ) );
vi.mock( 'src/lib/shell-open-external-wrapper', () => ( { shellOpenExternalWrapper: vi.fn() } ) );
vi.mock( 'electron', async () => {
	const { EventEmitter } = await import( 'node:events' );
	return {
		BrowserWindow: vi.fn(
			class extends EventEmitter {
				webContents = { setWindowOpenHandler: vi.fn(), on: vi.fn() };
				loadFile = vi.fn();
				focus = vi.fn();
			}
		),
		app: { getVersion: () => '1.0.0' },
	};
} );

describe( 'escapeSingleQuotes', () => {
	it( 'should escape single quotes in a string', () => {
		const input = "Don't worry about 'it";
		const expected = "Don\\'t worry about \\'it";
		expect( escapeSingleQuotes( input ) ).toBe( expected );
	} );

	it( 'should handle strings with no single quotes', () => {
		const input = 'This string has no single quotes';
		const expected = 'This string has no single quotes';
		expect( escapeSingleQuotes( input ) ).toBe( expected );
	} );

	it( 'should handle empty string', () => {
		const input = '';
		const expected = '';
		expect( escapeSingleQuotes( input ) ).toBe( expected );
	} );

	it( 'should handle Windows path with single quotes', () => {
		const input = "it's just C:\\Users\\O'Reilly\\docs\\.";
		const expected = "it\\'s just C:\\\\Users\\\\O\\'Reilly\\\\docs\\\\.";
		expect( escapeSingleQuotes( input ) ).toBe( expected );
	} );
} );

describe( 'openAboutWindow', () => {
	const originalPlatform = process.platform;
	const parent = {} as BrowserWindow;
	beforeEach( () => {
		vi.mocked( getExistingMainWindow ).mockReturnValue( parent );
		Object.defineProperty( process, 'platform', { value: 'linux' } );
	} );
	afterEach( () => {
		for ( const win of vi.mocked( BrowserWindow ).mock.instances ) {
			win.emit( 'closed' );
		}
		vi.clearAllMocks();
		Object.defineProperty( process, 'platform', { value: originalPlatform } );
	} );
	it( 'uses the main window as the Linux dialog parent even during a hidden capture', () => {
		openAboutWindow();
		expect( BrowserWindow ).toHaveBeenCalledWith(
			expect.objectContaining( { parent, modal: true, resizable: false } )
		);
	} );
	it( 'opens without a parent if the main window has closed', () => {
		vi.mocked( getExistingMainWindow ).mockReturnValue( null );
		openAboutWindow();
		expect( vi.mocked( BrowserWindow ).mock.calls[ 0 ][ 0 ] ).not.toHaveProperty( 'parent' );
	} );
	it( 'refocuses the open dialog and lets it reopen after closing', () => {
		openAboutWindow();
		const win = vi.mocked( BrowserWindow ).mock.instances[ 0 ];
		openAboutWindow();
		expect( win.focus ).toHaveBeenCalledOnce();
		expect( BrowserWindow ).toHaveBeenCalledOnce();
		win.emit( 'closed' );
		openAboutWindow();
		expect( BrowserWindow ).toHaveBeenCalledTimes( 2 );
	} );
	it.each( [ 'darwin', 'win32' ] )( 'keeps About unparented on %s', ( platform ) => {
		Object.defineProperty( process, 'platform', { value: platform } );
		openAboutWindow();
		expect( getExistingMainWindow ).not.toHaveBeenCalled();
		expect( vi.mocked( BrowserWindow ).mock.calls[ 0 ][ 0 ] ).not.toHaveProperty( 'parent' );
	} );
} );
