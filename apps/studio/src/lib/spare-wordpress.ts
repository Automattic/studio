import { executeCliCommand } from 'src/modules/cli/lib/execute-command';

// Leaves the app's launch, or a site's first pages, to finish first. Half of the people on Windows
// start a site within 14 seconds of opening the app.
const DELAY_MS = 30_000;

let timer: NodeJS.Timeout | undefined;

/**
 * Has the CLI prepare a copy of WordPress for the next new site, which makes creating it several
 * times faster on Windows. See `apps/cli/lib/spare-wordpress.ts`.
 */
export function prepareSpareWordPress(): void {
	if ( process.platform !== 'win32' ) {
		return;
	}
	clearTimeout( timer );
	timer = setTimeout( () => {
		const [ emitter ] = executeCliCommand( [ '_prepare-spare-wordpress' ], { output: 'ignore' } );
		// Already reported by the CLI runner.
		emitter.on( 'error', () => {} );
	}, DELAY_MS );
}
