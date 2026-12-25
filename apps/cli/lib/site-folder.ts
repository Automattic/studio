import path from 'path';
import { isEmptyDir } from '@studio/common/lib/fs-utils';
import { isErrnoException } from '@studio/common/lib/is-errno-exception';

/**
 * Whether the user deleted or emptied the site's folder.
 *
 * False when in doubt: a folder on a disk or network share that isn't
 * connected, or one Studio may not read, looks missing too. A missing folder
 * counts as deleted only when the folder around it still holds something,
 * because a disconnected disk can leave its mount point behind, empty.
 */
export async function isSiteFolderDeleted( sitePath: string ): Promise< boolean > {
	try {
		return await isEmptyDir( sitePath );
	} catch ( error ) {
		if ( ! isErrnoException( error ) || error.code !== 'ENOENT' ) {
			return false;
		}
	}

	return isEmptyDir( path.dirname( sitePath ) ).then(
		( isEmpty ) => ! isEmpty,
		() => false
	);
}
