import { textResult } from '@studio/agent/core/tools/utils';
import { ToolError } from '@studio/agent/core/tools/tool-error';

// Shared by the preview tools: the text `fn` returns, or its failure as a tool error.
export async function runPreviewCommand( fn: () => Promise< string >, errorPrefix: string ) {
	try {
		return textResult( await fn() );
	} catch ( error ) {
		throw new ToolError(
			`${ errorPrefix }: ${ error instanceof Error ? error.message : String( error ) }`,
			error
		);
	}
}
