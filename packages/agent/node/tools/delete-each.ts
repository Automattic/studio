import { ToolError } from '@studio/agent/core/tools/tool-error';
import { textResult } from '@studio/agent/core/tools/utils';

/**
 * Deletes each target in turn. One that fails doesn't stop the others: the error then says what
 * was deleted and what wasn't.
 */
export async function deleteEach(
	targets: string[],
	kind: string,
	remove: ( target: string ) => Promise< string >
) {
	const results: string[] = [];
	let failure: unknown;
	for ( const target of new Set( targets ) ) {
		try {
			results.push( await remove( target ) );
		} catch ( error ) {
			failure ??= error;
			results.push(
				`Failed to delete ${ kind } "${ target }": ${
					error instanceof Error ? error.message : String( error )
				}`
			);
		}
	}
	const text = results.join( '\n' );
	if ( failure ) {
		throw new ToolError( text, failure );
	}
	return textResult( text );
}
