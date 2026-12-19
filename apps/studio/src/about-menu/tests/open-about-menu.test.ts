/**
 * @vitest-environment node
 */
import { BrowserWindow } from 'electron';
import { vi } from 'vitest';
import {
	escapeSingleQuotes,
	getAboutWindowOptions,
	openAboutWindow,
} from 'src/about-menu/open-about-menu';
import { ABOUT_WINDOW_HEIGHT, ABOUT_WINDOW_WIDTH } from 'src/constants';

const { constructedOptions, mockGetFocusedWindow, mockGetAllWindows, windowEventHandlers } =
	vi.hoisted( () => ( {
		constructedOptions: [] as Electron.BrowserWindowConstructorOptions[],
		mockGetFocusedWindow: vi.fn(),
		mockGetAllWindows: vi.fn( (): BrowserWindow[] => [] ),
		windowEventHandlers: new Map< string, Array< ( ...args: unknown[] ) => void > >(),
	} ) );

vi.mock( 'src/lib/shell-open-external-wrapper', () => ( {
	shellOpenExternalWrapper: vi.fn(),
} ) );

vi.mock( 'electron', () => {
	class MockBrowserWindow {
		static getFocusedWindow = mockGetFocusedWindow;
		static getAllWindows = mockGetAllWindows;

		webContents = {
			setWindowOpenHandler: vi.fn(),
			on: vi.fn(),
			executeJavaScript: vi.fn().mockResolvedValue( undefined ),
		};

		constructor( options: Electron.BrowserWindowConstructorOptions ) {
			constructedOptions.push( options );
		}

		on = vi.fn( ( event: string, handler: ( ...args: unknown[] ) => void ) => {
			const handlers = windowEventHandlers.get( event ) ?? [];
			handlers.push( handler );
			windowEventHandlers.set( event, handlers );
		} );

		loadFile = vi.fn();
		focus = vi.fn();
		isDestroyed = vi.fn( () => false );
	}

	return {
		BrowserWindow: MockBrowserWindow,
		app: {
			getVersion: vi.fn( () => '1.0.0' ),
		},
	};
} );

function createParentWindow(): BrowserWindow {
	return {
		isDestroyed: () => false,
	} as BrowserWindow;
}

function closeAboutWindow() {
	for ( const handler of windowEventHandlers.get( 'closed' ) ?? [] ) {
		handler();
	}
	windowEventHandlers.clear();
}

const originalPlatform = process.platform;
const sharedAboutWindowOptions = {
	width: ABOUT_WINDOW_WIDTH,
	height: ABOUT_WINDOW_HEIGHT,
	resizable: false,
	minimizable: false,
	maximizable: false,
	modal: true,
	webPreferences: {
		contextIsolation: true,
	},
};

beforeEach( () => {
	constructedOptions.length = 0;
	windowEventHandlers.clear();
	mockGetFocusedWindow.mockReset();
	mockGetAllWindows.mockReset();
	mockGetAllWindows.mockReturnValue( [] );
} );

afterEach( () => {
	closeAboutWindow();
	Object.defineProperty( process, 'platform', { value: originalPlatform } );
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

describe( 'getAboutWindowOptions', () => {
	it( 'parents the About window on Linux so the window manager hides minimize and maximize', () => {
		const parentWindow = createParentWindow();

		expect( getAboutWindowOptions( parentWindow, 'linux' ) ).toEqual( {
			...sharedAboutWindowOptions,
			parent: parentWindow,
		} );
	} );

	it( 'does not parent the About window on Linux when no parent is available', () => {
		expect( getAboutWindowOptions( null, 'linux' ) ).toEqual( sharedAboutWindowOptions );
	} );

	it( 'does not parent the About window on Linux when the parent is destroyed', () => {
		const parentWindow = {
			isDestroyed: () => true,
		} as BrowserWindow;

		expect( getAboutWindowOptions( parentWindow, 'linux' ) ).toEqual( sharedAboutWindowOptions );
	} );

	it.each( [ 'darwin', 'win32' ] as const )(
		'keeps the existing About window configuration on %s',
		( platform ) => {
			const parentWindow = createParentWindow();

			expect( getAboutWindowOptions( parentWindow, platform ) ).toEqual( sharedAboutWindowOptions );
		}
	);
} );

describe( 'openAboutWindow', () => {
	it( 'opens a parented About window on Linux', () => {
		const parentWindow = createParentWindow();
		Object.defineProperty( process, 'platform', { value: 'linux' } );
		mockGetFocusedWindow.mockReturnValue( parentWindow );

		openAboutWindow();

		expect( constructedOptions ).toEqual( [
			{
				...sharedAboutWindowOptions,
				parent: parentWindow,
			},
		] );
	} );

	it( 'falls back to another open window on Linux when none is focused', () => {
		const parentWindow = createParentWindow();
		Object.defineProperty( process, 'platform', { value: 'linux' } );
		mockGetFocusedWindow.mockReturnValue( null );
		mockGetAllWindows.mockReturnValue( [ parentWindow ] );

		openAboutWindow();

		expect( constructedOptions[ 0 ]?.parent ).toBe( parentWindow );
	} );

	it.each( [ 'darwin', 'win32' ] as const )(
		'does not parent the About window on %s',
		( platform ) => {
			const parentWindow = createParentWindow();
			Object.defineProperty( process, 'platform', { value: platform } );
			mockGetFocusedWindow.mockReturnValue( parentWindow );

			openAboutWindow();

			expect( constructedOptions ).toEqual( [ sharedAboutWindowOptions ] );
		}
	);
} );
