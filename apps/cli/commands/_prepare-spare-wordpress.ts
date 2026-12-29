import os from 'node:os';
import { prepareSpareWordPress } from 'cli/lib/spare-wordpress';

/** Run by the desktop app in the background. Site creation works without it. */
export async function commandHandler(): Promise< void > {
	try {
		// The PHP processes that open the files inherit this.
		os.setPriority( os.constants.priority.PRIORITY_BELOW_NORMAL );
		await prepareSpareWordPress();
	} catch ( error ) {
		console.error( 'Failed to prepare WordPress for the next site:', error );
	}
}
