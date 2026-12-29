import { randomUUID } from 'node:crypto';
import {
	isUiControlResult,
	type UiControlAction,
	type UiControlResult,
} from '@studio/agent/protocol/ui-control';
import {
	readUserPreferences,
	userPreferencesPatchSchema,
	writeUserPreferences,
} from '@studio/common/lib/user-settings/user-preferences';
import { emitEvent } from 'cli/ai/json-events';
import { STUDIO_SITES_ROOT } from 'cli/lib/site-paths';
import type { StudioAgentUi } from '@studio/agent/core/host';

// Opening a tab can start a stopped site first.
const UI_CONTROL_TIMEOUT_MS = 60_000;

// Asks the Studio app that forked this process to run `action` in its UI, and waits for its
// answer over the Node IPC channel.
export function requestUiControl(
	action: UiControlAction,
	signal?: AbortSignal,
	timeoutMs = UI_CONTROL_TIMEOUT_MS
): Promise< UiControlResult > {
	const requestId = randomUUID();
	return new Promise< UiControlResult >( ( resolve ) => {
		const settle = ( result: UiControlResult ) => {
			clearTimeout( timer );
			process.off( 'message', onMessage );
			signal?.removeEventListener( 'abort', onAbort );
			resolve( result );
		};
		const onMessage = ( message: unknown ) => {
			const answer = message as { type?: string; requestId?: string; result?: unknown } | null;
			if ( answer?.type !== 'ui.result' || answer.requestId !== requestId ) {
				return;
			}
			settle(
				isUiControlResult( answer.result )
					? answer.result
					: { ok: false, error: 'The Studio app sent an answer that could not be read.' }
			);
		};
		const onAbort = () => settle( { ok: false, error: 'Cancelled.' } );
		const timer = setTimeout(
			() =>
				settle( {
					ok: false,
					error:
						'The Studio app did not answer. Its window may be closed. Do not retry; tell the user.',
				} ),
			timeoutMs
		);
		process.on( 'message', onMessage );
		signal?.addEventListener( 'abort', onAbort, { once: true } );
		emitEvent( { type: 'ui.request', timestamp: new Date().toISOString(), requestId, action } );
	} );
}

// The app's settings, read from and saved to the config file with the code the apps use.
export const uiSettings: NonNullable< StudioAgentUi[ 'settings' ] > = {
	read: () => readUserPreferences( { sitesRoot: STUDIO_SITES_ROOT } ),
	async write( patches, keys ) {
		for ( const patch of patches ) {
			await writeUserPreferences( userPreferencesPatchSchema.parse( patch ), {
				sitesRoot: STUDIO_SITES_ROOT,
			} );
		}
		emitEvent( { type: 'settings.changed', timestamp: new Date().toISOString(), keys } );
	},
};
