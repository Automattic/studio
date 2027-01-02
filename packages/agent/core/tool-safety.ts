// A call cut off at the model's output limit never gets here: pi's loop fails
// it. These limits only stop a runaway payload. A call they refuse is one the
// model has already written in full, so they sit above any normal file or command.
export const STUDIO_FILE_TOOL_MAX_BYTES = 64 * 1024;
export const STUDIO_BASH_COMMAND_MAX_BYTES = 32 * 1024;

const encoder = new TextEncoder();

function getByteLength( value: string ): number {
	return encoder.encode( value ).length;
}

function formatBytes( bytes: number ): string {
	return `${ bytes } bytes`;
}

export function getStringParam( params: unknown, key: string ): string | undefined {
	if ( ! params || typeof params !== 'object' ) {
		return undefined;
	}
	const value = ( params as Record< string, unknown > )[ key ];
	return typeof value === 'string' ? value : undefined;
}

function getEditEntries( params: unknown ): Array< { oldText: string; newText: string } > {
	if ( ! params || typeof params !== 'object' ) {
		return [];
	}
	let edits = ( params as Record< string, unknown > ).edits;
	// Some models send the array as a JSON string; pi parses it the same way.
	if ( typeof edits === 'string' ) {
		try {
			edits = JSON.parse( edits );
		} catch {
			return [];
		}
	}
	if ( ! Array.isArray( edits ) ) {
		return [];
	}
	return edits.map( ( edit ) => ( {
		oldText: getStringParam( edit, 'oldText' ) ?? '',
		newText: getStringParam( edit, 'newText' ) ?? '',
	} ) );
}

function getPayloadRecoveryAdvice( toolName: string ): string {
	if ( toolName === 'Bash' ) {
		return 'Split the work into smaller Write/Edit calls. Do not retry with Bash heredocs or Python scripts; they carry the same large payload risk.';
	}
	return 'Write a small skeleton and fill it with Edit calls that stay under the limit, several edits[] entries per call. Do not split the content across multiple files to concatenate later; that hits the same limit on the concatenation step.';
}

function createPayloadLimitMessage(
	toolName: string,
	fieldName: string,
	actualBytes: number,
	maxBytes: number
): string {
	return `${ toolName } ${ fieldName } is ${ formatBytes(
		actualBytes
	) }, exceeding Studio's ${ formatBytes(
		maxBytes
	) } single-call safety limit. ${ getPayloadRecoveryAdvice( toolName ) }`;
}

export function getPayloadLimitViolation( toolName: string, params: unknown ): string | undefined {
	if ( toolName === 'Write' ) {
		const content = getStringParam( params, 'content' );
		const bytes = content ? getByteLength( content ) : 0;
		if ( bytes > STUDIO_FILE_TOOL_MAX_BYTES ) {
			return createPayloadLimitMessage( toolName, 'content', bytes, STUDIO_FILE_TOOL_MAX_BYTES );
		}
	}

	if ( toolName === 'Edit' ) {
		// The edit tool takes `{ path, edits: [ { oldText, newText } ] }`; the
		// limit applies to the whole call, so sum every entry.
		const edits = getEditEntries( params );
		const bytes = edits.reduce(
			( total, edit ) => total + getByteLength( edit.oldText ) + getByteLength( edit.newText ),
			0
		);
		if ( bytes > STUDIO_FILE_TOOL_MAX_BYTES ) {
			return createPayloadLimitMessage( toolName, 'edits', bytes, STUDIO_FILE_TOOL_MAX_BYTES );
		}
	}

	if ( toolName === 'Bash' ) {
		const command = getStringParam( params, 'command' );
		const bytes = command ? getByteLength( command ) : 0;
		if ( bytes > STUDIO_BASH_COMMAND_MAX_BYTES ) {
			return createPayloadLimitMessage( toolName, 'command', bytes, STUDIO_BASH_COMMAND_MAX_BYTES );
		}
	}

	return undefined;
}
