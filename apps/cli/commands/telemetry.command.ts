import { __ } from '@wordpress/i18n';
import { StudioArgv } from 'cli/types';

export const TELEMETRY_ACTIONS = [ 'status', 'on', 'off' ] as const;
export type TelemetryAction = ( typeof TELEMETRY_ACTIONS )[ number ];

export const registerCommand = ( yargs: StudioArgv ) => {
	return yargs.command( {
		command: 'telemetry [action]',
		describe: __( 'Check or change whether usage data is shared' ),
		builder: ( telemetryYargs ) =>
			telemetryYargs.positional( 'action', {
				type: 'string',
				choices: TELEMETRY_ACTIONS,
				default: 'status' as const,
				describe: __( 'Show the setting, or turn sharing on or off' ),
			} ),
		handler: async ( argv ) => {
			const { runCommand } = await import( 'cli/commands/telemetry' );
			return runCommand( argv.action );
		},
	} );
};
