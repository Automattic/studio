import type { PortConflict, PortConflictResult } from '@studio/common/lib/port-holder';

/** A site can't start because another app holds a port its custom domain needs. */
export class PortConflictError extends Error {
	readonly conflict: PortConflict;

	constructor( { error, portConflict }: PortConflictResult ) {
		super( error );
		this.name = 'PortConflictError';
		this.conflict = portConflict;
	}
}

export function isPortConflictResult( value: unknown ): value is PortConflictResult {
	return !! value && typeof value === 'object' && 'portConflict' in value && 'error' in value;
}
