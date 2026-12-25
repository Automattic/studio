import { isErrnoException } from '@studio/common/lib/is-errno-exception';
import { __, sprintf } from '@wordpress/i18n';

/** Whether a file operation failed because this process may not write there, as in an agent's sandbox. */
export function isWriteAccessError( error: unknown ): boolean {
	return isErrnoException( error ) && [ 'EACCES', 'EPERM', 'EROFS' ].includes( error.code ?? '' );
}

export function getAccessDeniedMessage( deniedPath: string ): string {
	return sprintf(
		/* translators: %s: path of a file or folder */
		__(
			'WordPress Studio is not allowed to open %s. If this command runs in a sandbox, give it read and write access to that folder.'
		),
		deniedPath
	);
}
