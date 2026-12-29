import { app, dialog } from 'electron';
import path from 'path';
import * as Sentry from '@sentry/electron/main';
import { getPhpBinaryRoot } from '@studio/common/lib/well-known-paths';
import sudo from '@vscode/sudo-prompt';
import { __ } from '@wordpress/i18n';
import { recordTracksEvent, TRACKS_EVENTS } from 'src/lib/tracks';
import { getMainWindow } from 'src/main-window';
import { readDesktopState, updateDesktopState } from 'src/storage/desktop-state';

// What sudo-prompt reports when the user cancels the Windows permission dialog.
const SUDO_PERMISSION_DENIED = 'User did not grant permission.';

// The saved answer to the prompt below, for Tracks. `yes_app_only` is a yes from before the prompt
// covered bundled PHP, which leaves PHP scanned.
export async function getDefenderPromptAnswer(): Promise<
	'yes' | 'yes_app_only' | 'no' | 'none' | undefined
> {
	if ( process.platform !== 'win32' ) {
		return undefined;
	}
	const { promptWindowsSpeedUpResult: answer } = await readDesktopState();
	if ( answer?.response === 'yes' ) {
		return answer.includesPhp ? 'yes' : 'yes_app_only';
	}
	return answer?.response ?? 'none';
}

function recordDefenderPromptAnswer(
	outcome: 'excluded' | 'permission_denied' | 'failed' | 'declined',
	skipIfAlreadyPrompted: boolean
) {
	void recordTracksEvent( TRACKS_EVENTS.DEFENDER_PROMPT_ANSWERED, {
		outcome,
		entry_point: skipIfAlreadyPrompted ? 'launch' : 'help_menu',
	} ).catch( ( error ) => Sentry.captureException( error ) );
}

export async function promptWindowsSpeedUpSites( {
	skipIfAlreadyPrompted,
}: {
	skipIfAlreadyPrompted: boolean;
} ) {
	if ( process.platform !== 'win32' || process.env.E2E ) {
		return;
	}

	const { promptWindowsSpeedUpResult: previousResult } = await readDesktopState();
	const currentAppVersion = app.getVersion();
	// A yes given before the prompt covered bundled PHP is asked once more.
	if (
		skipIfAlreadyPrompted &&
		( previousResult?.includesPhp ||
			( previousResult?.response === 'no' &&
				( previousResult.dontAskAgain || previousResult.appVersion === currentAppVersion ) ) )
	) {
		return;
	}

	const AUTOMATIC_UPDATE = __( 'Sounds good, do it for me.' );
	const NOT_INTERESTED = __( "I'm not interested." );

	const buttons = [ AUTOMATIC_UPDATE, NOT_INTERESTED ];

	const mainWindow = await getMainWindow();
	const { response, checkboxChecked } = await dialog.showMessageBox( mainWindow, {
		type: 'question',
		buttons,
		title: __( 'Want to speed up site creation?' ),
		message: __(
			"Microsoft Defender's real-time scanning may slow site creation. To speed it up, we recommend excluding files opened by WordPress Studio and its bundled PHP processes from real-time scanning."
		),
		...( skipIfAlreadyPrompted && { checkboxLabel: __( "Don't ask again" ) } ),
		cancelId: buttons.indexOf( NOT_INTERESTED ),
	} );

	switch ( response ) {
		case buttons.indexOf( AUTOMATIC_UPDATE ):
			// Saved first so a cancelled UAC prompt doesn't re-ask on every launch; Help retries.
			await updateDesktopState( {
				promptWindowsSpeedUpResult: {
					response: 'yes',
					appVersion: currentAppVersion,
					dontAskAgain: checkboxChecked,
					includesPhp: true,
				},
			} );
			try {
				await excludeProcessInWindowsDefender();
				recordDefenderPromptAnswer( 'excluded', skipIfAlreadyPrompted );
			} catch ( error ) {
				recordDefenderPromptAnswer(
					error instanceof Error && error.message === SUDO_PERMISSION_DENIED
						? 'permission_denied'
						: 'failed',
					skipIfAlreadyPrompted
				);
				const mainWindow = await getMainWindow();
				await dialog.showMessageBox( mainWindow, {
					type: 'error',
					title: __( 'Something went wrong' ),
					message: __(
						'The configuration couldn\'t be changed to speed up site creation.\n\nTo initiate this process again, please go to "Help > How can I make WordPress Studio faster?" in the application menu.'
					),
				} );
			}
			break;
		case buttons.indexOf( NOT_INTERESTED ):
			await updateDesktopState( {
				promptWindowsSpeedUpResult: {
					response: 'no',
					appVersion: currentAppVersion,
					dontAskAgain: checkboxChecked,
				},
			} );
			recordDefenderPromptAnswer( 'declined', skipIfAlreadyPrompted );
			break;
	}
}

async function excludeProcessInWindowsDefender() {
	let exePath = app.getPath( 'exe' );
	// When the app is packaged, the exe path points to "%appdata%\Local\studio\app-{app-version}\Studio.exe".
	// Match all installed versions so app and PHP updates don't need new exclusions.
	if ( app.isPackaged ) {
		const exeFilename = path.win32.basename( exePath );
		const exeDir = path.win32.dirname( exePath );
		exePath = path.win32.join( exeDir, '..', 'app-*', exeFilename );
	}
	const phpPath = path.win32.join( getPhpBinaryRoot(), '*', 'php.exe' );
	const exclusions = [ exePath, phpPath ]
		.map( ( processPath ) => `'${ processPath.replace( /['‘’‚‛]/g, '$&$&' ) }'` )
		.join( ', ' );
	const script = `Add-MpPreference -ExclusionProcess ${ exclusions } -ErrorAction Stop`;
	// sudo-prompt runs the command in a batch file, where even quoted paths can be expanded.
	const command = `PowerShell -NoProfile -EncodedCommand ${ Buffer.from(
		script,
		'utf16le'
	).toString( 'base64' ) }`;
	const options = {
		name: 'WordPress Studio',
	};
	await new Promise< void >( ( resolve, reject ) =>
		sudo.exec( command, options, function ( error ) {
			if ( error ) {
				reject( error );
				return;
			}
			resolve();
		} )
	);
}
