import { ConfigTooNewError, getConfigPath, readConfig } from '@studio/common/lib/config/store';
import { isErrnoException } from '@studio/common/lib/is-errno-exception';
import { getAccessDeniedMessage } from 'cli/lib/access-denied';
import { getUpdateInstruction } from 'cli/lib/update-notifier';

/**
 * Brings the config file up to date, and stops a CLI older than the file before it reads it.
 * Returns what to tell the user when the CLI can't go on for a reason only they can fix, such
 * as an agent's sandbox that keeps the CLI out of the config directory.
 */
export async function prepareConfig( version: string ): Promise< string | undefined > {
	try {
		await readConfig();
	} catch ( error ) {
		if ( error instanceof ConfigTooNewError ) {
			return `${ error.message } ${ getUpdateInstruction( version ) }`;
		}
		if ( isErrnoException( error ) && ( error.code === 'EPERM' || error.code === 'EACCES' ) ) {
			return getAccessDeniedMessage( error.path ?? getConfigPath() );
		}
		throw error;
	}
}
