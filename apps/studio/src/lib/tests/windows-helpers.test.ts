/**
 * @vitest-environment node
 */
import { app, dialog, BrowserWindow } from 'electron';
import { vi } from 'vitest';
import sudo from '@vscode/sudo-prompt';
import { recordTracksEvent } from 'src/lib/tracks';
import { getMainWindow } from 'src/main-window';
import { readDesktopState, updateDesktopState } from 'src/storage/desktop-state';
import { getDefenderPromptAnswer, promptWindowsSpeedUpSites } from '../windows-helpers';

vi.mock( 'src/main-window' );
vi.mock( import( 'src/lib/tracks' ), async ( importActual ) => ( {
	...( await importActual() ),
	recordTracksEvent: vi.fn().mockResolvedValue( undefined ),
} ) );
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
				dontAskAgain: false,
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
				dontAskAgain: false,
				includesPhp: true,
			},
		} );

		mockReadDesktopState.mockResolvedValue( mockUpdateDesktopState.mock.calls[ 0 ][ 0 ] );
		await promptWindowsSpeedUpSites( { skipIfAlreadyPrompted: true } );

		expect( mockDialogShowMessageBox ).toHaveBeenCalledTimes( 1 );
		expect( mockSudoExec ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'does not ask again on the next launch when the exclusion fails', async () => {
		mockReadDesktopState.mockResolvedValue( {} );
		mockDialogShowMessageBox.mockResolvedValue( { response: 0, checkboxChecked: false } );
		mockSudoExec.mockImplementationOnce(
			( _command, _options, callback ) =>
				callback?.( new Error( 'User did not grant permission.' ) )
		);

		await promptWindowsSpeedUpSites( { skipIfAlreadyPrompted: true } );
		expect( mockDialogShowMessageBox ).toHaveBeenLastCalledWith(
			expect.anything(),
			expect.objectContaining( { type: 'error' } )
		);

		mockReadDesktopState.mockResolvedValue( mockUpdateDesktopState.mock.calls[ 0 ][ 0 ] );
		await promptWindowsSpeedUpSites( { skipIfAlreadyPrompted: true } );
		expect( mockDialogShowMessageBox ).toHaveBeenCalledTimes( 2 );
	} );

	it.each( [
		[ 'asks again after an update', '1.2.2', false, true ],
		[ 'skips for the same version', currentVersion, false, false ],
		[ 'skips when the user chose not to be asked again', '1.2.2', true, false ],
	] )( 'after a previous no, %s', async ( _label, appVersion, dontAskAgain, prompts ) => {
		mockReadDesktopState.mockResolvedValue( {
			promptWindowsSpeedUpResult: { response: 'no', appVersion, dontAskAgain },
		} );

		await promptWindowsSpeedUpSites( { skipIfAlreadyPrompted: true } );

		expect( mockDialogShowMessageBox ).toHaveBeenCalledTimes( prompts ? 1 : 0 );
		expect( mockSudoExec ).not.toHaveBeenCalled();
	} );

	it.each( [
		[ 'declined', 1, null, true, 'launch' ],
		[ 'excluded', 0, null, false, 'help_menu' ],
		[ 'permission_denied', 0, 'User did not grant permission.', true, 'launch' ],
		[ 'failed', 0, 'Command failed', true, 'launch' ],
	] )( 'records %s', async ( outcome, response, error, skipIfAlreadyPrompted, entryPoint ) => {
		vi.mocked( recordTracksEvent ).mockClear();
		mockDialogShowMessageBox.mockResolvedValue( { response, checkboxChecked: false } );
		mockSudoExec.mockImplementationOnce(
			( _command, _options, callback ) => callback?.( error ? new Error( error ) : undefined )
		);

		await promptWindowsSpeedUpSites( { skipIfAlreadyPrompted } );

		expect( recordTracksEvent ).toHaveBeenCalledExactlyOnceWith(
			'studio_defender_prompt_answered',
			{ outcome, entry_point: entryPoint }
		);
		mockSudoExec.mockReset();
	} );
} );

it.each( [
	[ 'none', undefined ],
	[ 'no', { response: 'no' } ],
	[ 'yes', { response: 'yes', includesPhp: true } ],
	[ 'yes_app_only', { response: 'yes' } ],
] as const )( 'reports a saved answer as %s', async ( expected, saved ) => {
	mockReadDesktopState.mockResolvedValue( {
		promptWindowsSpeedUpResult: saved && {
			appVersion: currentVersion,
			dontAskAgain: false,
			...saved,
		},
	} );

	await expect( getDefenderPromptAnswer() ).resolves.toBe( expected );
} );
