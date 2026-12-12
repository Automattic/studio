import { __ } from '@wordpress/i18n';
import type { Checkpoint } from '@/data/core';

/** Returns the checkpoint's name or what triggered it. */
export function describeCheckpoint( { origin }: Checkpoint ): string | undefined {
	switch ( origin.kind ) {
		case 'prompt':
			return origin.prompt?.trim() || __( 'Before a chat message' );
		case 'manual':
			return origin.name?.trim() || undefined;
		case 'pull':
			return __( 'Before pull' );
		case 'import':
			return __( 'Before import' );
		case 'restore':
			return __( 'Before restore' );
	}
}

/** The disk space `bytes` take, in the largest unit that keeps them above one. */
export function formatCheckpointSize( bytes: number, locale?: string ): string {
	const [ unit, size ] =
		bytes >= 1024 ** 3
			? [ 'gigabyte', bytes / 1024 ** 3 ]
			: bytes >= 1024 ** 2
			? [ 'megabyte', bytes / 1024 ** 2 ]
			: [ 'kilobyte', bytes / 1024 ];
	return new Intl.NumberFormat( locale, {
		style: 'unit',
		unit,
		maximumFractionDigits: 1,
	} ).format( size );
}
