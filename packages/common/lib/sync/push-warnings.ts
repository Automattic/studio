import { __ } from '@wordpress/i18n';
import type { SyncOption } from '@studio/common/types/sync';

export function pushesDatabase( optionsToSync: SyncOption[] | undefined ): boolean {
	return !! optionsToSync?.some( ( option ) => option === 'all' || option === 'sqls' );
}

// A push never sends users, and the WordPress.com importer gives posts whose author isn't a user
// of the live site to the account that pushed.
export function getPushUsersWarning(): string {
	return __(
		'Users aren’t published: posts by authors who aren’t users of the live site are credited to you.'
	);
}
