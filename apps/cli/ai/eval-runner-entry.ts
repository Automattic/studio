import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { claimPortRange } from './eval-port-range';

// Exit even if an eval dependency installs its own signal handlers.
process.once( 'SIGTERM', () => process.exit( 143 ) );
process.once( 'SIGINT', () => process.exit( 130 ) );

// Each case creates its sites in a folder of its own, so concurrent cases,
// including repeats of one case, never share or delete each other's sites.
// Set before the runner loads: the sites root is read once, when site-paths loads.
process.env.E2E = '1';
const sitesRoot = realpathSync( mkdtempSync( path.join( os.tmpdir(), 'studio-eval-sites-' ) ) );
process.env.E2E_SITES_ROOT = sitesRoot;
// Also remove the root if startup fails before the runner can clean up.
process.once( 'exit', () => {
	try {
		rmSync( sitesRoot, { recursive: true, force: true } );
	} catch ( error ) {
		console.warn( '[eval-runner] could not remove the disposable sites root:', error );
	}
} );
// And runs them under a process manager of its own, so the sites the user
// runs in Studio, up to the manager's limit, never keep a case's from
// starting, and the case's PHP never queues behind theirs. Set before the
// runner loads: the daemon paths are read once, when cli/lib/paths loads.
process.env.STUDIO_PROCESS_MANAGER_HOME = mkdtempSync(
	path.join( os.tmpdir(), 'studio-eval-pm-' )
);

// Set before the port finder loads: it reads its first port then. A port the
// user picked stays theirs.
void ( async () => {
	process.env.STUDIO_BASE_PORT ??= String( await claimPortRange() );
	const { main } = await import( './eval-runner' );
	await main( sitesRoot );
} )();
