import { recordTracksEvent, TRACKS_EVENTS } from 'cli/lib/tracks';
import type { ShellProblemReason } from '@studio/providers';

export function trackSshShellProblem( reason: ShellProblemReason ): void {
	void recordTracksEvent( TRACKS_EVENTS.SSH_SHELL_PROBLEM, { reason } ).catch( () => undefined );
}
