import { __ } from '@wordpress/i18n';
import type { SyncOption } from '@studio/common/types/sync';

export function pushesDatabase( optionsToSync: SyncOption[] | undefined ): boolean {
	return !! optionsToSync?.some( ( option ) => option === 'all' || option === 'sqls' );
}

// A push never sends users, and the live site gives posts whose author isn't one of its users to an
// administrator: the account that pushed, or the first administrator when the host doesn't know who.
export function getPushUsersWarning(): string {
	return __(
		'Users aren’t published: posts by authors who aren’t users of the live site are credited to an administrator of the live site.'
	);
}
