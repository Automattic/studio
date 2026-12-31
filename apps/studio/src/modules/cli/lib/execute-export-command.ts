import { ExportEvents, exportIpcEventSchema } from '@studio/common/lib/import-export-events';
import { TypedEventEmitter } from '@studio/common/lib/typed-event-emitter';
import { executeCliCommand } from 'src/modules/cli/lib/execute-command';

type ExportCliLifecycleEventMap = {
	completed: void;
	failed: { error: Error; displayError: unknown };
};
type ExportCliLifecycleEventEmitter = TypedEventEmitter< ExportCliLifecycleEventMap >;

export function executeExportCliCommand(
	siteId: string,
	args: string[]
): ExportCliLifecycleEventEmitter {
	const [ cliEventEmitter ] = executeCliCommand( args, {
		output: 'capture',
		logPrefix: siteId,
	} );
	const lifecycleEventEmitter = new TypedEventEmitter< ExportCliLifecycleEventMap >();
	let structuredExportError: unknown;
	let didEmitFinalLifecycleEvent = false;

	function emitFailure( error: Error ) {
		if ( didEmitFinalLifecycleEvent ) {
			return;
		}
		didEmitFinalLifecycleEvent = true;
		lifecycleEventEmitter.emit( 'failed', {
			error,
			displayError: structuredExportError ?? error,
		} );
	}

	cliEventEmitter.on( 'data', ( { data } ) => {
		const parsed = exportIpcEventSchema.safeParse( data );

		if ( parsed.success ) {
			if ( parsed.data.event[ 0 ] === ExportEvents.EXPORT_ERROR ) {
				structuredExportError = parsed.data.event[ 1 ];
			}
		}
	} );

	cliEventEmitter.on( 'error', ( { error } ) => {
		emitFailure( error );
	} );

	cliEventEmitter.on( 'failure', ( { error } ) => {
		emitFailure( error );
	} );

	cliEventEmitter.on( 'success', () => {
		if ( didEmitFinalLifecycleEvent ) {
			return;
		}
		didEmitFinalLifecycleEvent = true;
		lifecycleEventEmitter.emit( 'completed' );
	} );

	return lifecycleEventEmitter;
}
