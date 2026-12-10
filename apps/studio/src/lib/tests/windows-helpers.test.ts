/**
 * @vitest-environment node
 */
import { app, dialog, BrowserWindow } from 'electron';
import { vi } from 'vitest';
import sudo from '@vscode/sudo-prompt';
import { getMainWindow } from 'src/main-window';
import { readDesktopState, updateDesktopState } from 'src/storage/desktop-state';
import { promptWindowsSpeedUpSites } from '../windows-helpers';

vi.mock( 'src/main-window' );
vi.mock( 'src/storage/desktop-state' );
vi.mock( import( 'electron' ), async ( importActual ) => {
	const actual = await importActual();
	class MockBrowserWindow {}
	return {
		...actual,
		BrowserWindow: MockBrowserWindow as typeof actual.BrowserWindow,
		app: {
			...actual.app,
			getVersion: vi.fn(),
			getPath: vi.fn(),
			isPackaged: true,
		},
		dialog: {
			...actual.dialog,
			showMessageBox: vi.fn(),
		},
	};
} );
vi.mock( '@vscode/sudo-prompt', () => ( {
	default: {
		exec: vi.fn().mockImplementation( ( _command, _options, callback ) => {
			callback( null );
		} ),
	},
} ) );

const mockReadDesktopState = vi.mocked( readDesktopState );
const mockUpdateDesktopState = vi.mocked( updateDesktopState );
const mockGetMainWindow = vi.mocked( getMainWindow );
const mockAppGetVersion = vi.mocked( app.getVersion );
const mockDialogShowMessageBox = vi.mocked( dialog.showMessageBox );
const mockSudoExec = vi.mocked( sudo.exec );

const currentVersion = '1.2.3';
const originalPlatform = process.platform;
const configDir = String.raw`C:\Users\Pat O'Neil\.studio`;

beforeEach( () => {
	mockGetMainWindow.mockResolvedValue( new BrowserWindow() );
	mockAppGetVersion.mockReturnValue( currentVersion );
	vi.mocked( app.getPath ).mockReturnValue(
		String.raw`C:\Users\Pat O'Neil\AppData\Local\studio\app-1.2.3\Studio.exe`
	);
	mockReadDesktopState.mockResolvedValue( {} );
	mockDialogShowMessageBox.mockResolvedValue( { response: 1, checkboxChecked: false } );
	vi.stubEnv( 'DEV_CONFIG_DIR', configDir );
	vi.stubEnv( 'E2E', undefined );
	Object.defineProperty( process, 'platform', { value: 'win32' } );
} );

afterEach( () => {
	vi.unstubAllEnvs();
	Object.defineProperty( process, 'platform', { value: originalPlatform } );
} );

describe( 'promptWindowsSpeedUpSites', () => {
	it( 'does not prompt on non-Windows platforms', async () => {
		Object.defineProperty( process, 'platform', { value: 'darwin' } );

		await promptWindowsSpeedUpSites( { skipIfAlreadyPrompted: false } );

		expect( mockDialogShowMessageBox ).not.toHaveBeenCalled();
		expect( mockSudoExec ).not.toHaveBeenCalled();
	} );

	it( 'offers the exclusions on Windows when there is no saved answer', async () => {
		await promptWindowsSpeedUpSites( { skipIfAlreadyPrompted: true } );

		expect( mockDialogShowMessageBox ).toHaveBeenCalledWith(
			expect.any( BrowserWindow ),
			expect.objectContaining( {
				type: 'question',
				message: expect.stringContaining( 'bundled PHP processes' ),
			} )
		);
		expect( mockUpdateDesktopState ).toHaveBeenCalledWith( {
			promptWindowsSpeedUpResult: {
				response: 'no',
				appVersion: currentVersion,
				dontAskAgain: true,
			},
		} );
		expect( mockSudoExec ).not.toHaveBeenCalled();
	} );

	it( 'adds both exclusions in one elevated command after renewing a previous yes', async () => {
		mockReadDesktopState.mockResolvedValue( {
			promptWindowsSpeedUpResult: {
				response: 'yes',
				appVersion: '1.2.2',
				dontAskAgain: true,
			},
		} );
		mockDialogShowMessageBox.mockResolvedValue( { response: 0, checkboxChecked: false } );

		await promptWindowsSpeedUpSites( { skipIfAlreadyPrompted: true } );

		expect( mockDialogShowMessageBox ).toHaveBeenCalledTimes( 1 );
		expect( mockSudoExec ).toHaveBeenCalledTimes( 1 );
		const [ command ] = mockSudoExec.mock.calls[ 0 ];
		const encodedScript = command.split( ' -EncodedCommand ' )[ 1 ];
		const script = Buffer.from( encodedScript, 'base64' ).toString( 'utf16le' );
		expect( script ).toContain(
			String.raw`Add-MpPreference -ExclusionProcess 'C:\Users\Pat O''Neil\AppData\Local\studio\app-*\Studio.exe', 'C:\Users\Pat O''Neil\.studio\php-bin\*\php.exe'`
		);
		expect( mockUpdateDesktopState ).toHaveBeenCalledWith( {
			promptWindowsSpeedUpResult: {
				response: 'yes',
				appVersion: currentVersion,
				dontAskAgain: true,
				phpExclusionApplied: true,
			},
		} );

		mockReadDesktopState.mockResolvedValue( mockUpdateDesktopState.mock.calls[ 0 ][ 0 ] );
		await promptWindowsSpeedUpSites( { skipIfAlreadyPrompted: true } );

		expect( mockDialogShowMessageBox ).toHaveBeenCalledTimes( 1 );
		expect( mockSudoExec ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'respects a previous no even after an update', async () => {
		mockReadDesktopState.mockResolvedValue( {
			promptWindowsSpeedUpResult: {
				response: 'no',
				appVersion: '1.2.2',
				dontAskAgain: false,
			},
		} );

		await promptWindowsSpeedUpSites( { skipIfAlreadyPrompted: true } );

		expect( mockDialogShowMessageBox ).not.toHaveBeenCalled();
		expect( mockSudoExec ).not.toHaveBeenCalled();

		// The Help menu still lets users opt in manually.
		await promptWindowsSpeedUpSites( { skipIfAlreadyPrompted: false } );

		expect( mockDialogShowMessageBox ).toHaveBeenCalledTimes( 1 );
	} );
} );
