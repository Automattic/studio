import { executeCliCommand } from 'src/modules/cli/lib/execute-command';

/**
 * Has the CLI get the site started last ready to start again, which makes its first start after
 * the computer restarts several times faster on Windows. See
 * `apps/cli/commands/_prepare-last-site.ts`.
 */
export function prepareLastSite(): void {
	if ( process.platform !== 'win32' ) {
		return;
	}
	const [ emitter ] = executeCliCommand( [ '_prepare-last-site' ], { output: 'ignore' } );
	// Already reported by the CLI runner.
	emitter.on( 'error', () => {} );
}
