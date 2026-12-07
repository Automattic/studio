import type { PortConflict } from '@studio/common/lib/port-holder';

/** A site can't start because another app holds a port it needs. */
export class PortConflictError extends Error {
	constructor(
		message: string,
		readonly conflict: PortConflict
	) {
		super( message );
		this.name = 'PortConflictError';
	}
}

/** The error for a server's answer to a start, when that answer reports a port conflict. */
export function toPortConflictError( answer: unknown ): PortConflictError | undefined {
	const { error, portConflict } = ( answer ?? {} ) as {
		error?: string;
		portConflict?: PortConflict;
	};
	return portConflict ? new PortConflictError( error ?? '', portConflict ) : undefined;
}
