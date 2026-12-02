import { syncOptionSchema } from '@studio/common/types/sync';
import { __, sprintf } from '@wordpress/i18n';
import { LoggerError } from 'cli/logger';
import type { SyncOption } from '@studio/common/types/sync';

export function parseSyncOptions( optionsString?: string ): SyncOption[] {
	if ( ! optionsString ) {
		return [ 'all' ];
	}

	return optionsString.split( ',' ).map( ( o ) => {
		const result = syncOptionSchema.safeParse( o.trim() );
		if ( ! result.success ) {
			throw new LoggerError(
				sprintf(
					__( 'Invalid sync option: %s. Valid options: %s' ),
					o.trim(),
					syncOptionSchema.options.join( ', ' )
				)
			);
		}
		return result.data;
	} );
}
