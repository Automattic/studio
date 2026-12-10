import type { AnyStudioAgentTool } from '@studio/agent/node';

// Runs a served tool for an MCP call. MCP wants `{content, isError}`; pi-native
// handlers throw — translate.
export async function runServedTool(
	tool: AnyStudioAgentTool,
	args: Record< string, unknown >,
	context: { onProgress?: ( message: string ) => void; signal?: AbortSignal } = {}
) {
	try {
		const result = await tool.rawHandler( args as never, context );
		return {
			content: result.content,
			structuredContent: result.structuredContent,
			_meta: result._meta,
			isError: false,
		};
	} catch ( error ) {
		const message = error instanceof Error ? error.message : String( error );
		return {
			content: [ { type: 'text' as const, text: message } ],
			isError: true,
		};
	}
}
