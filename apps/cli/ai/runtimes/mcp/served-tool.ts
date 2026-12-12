import { AfterChecks, checksSiteChanges, formatCallNotes } from '@studio/agent/node';
import type { AnyStudioAgentTool } from '@studio/agent/node';

// Runs a served tool for an MCP call. MCP wants `{content, isError}`; pi-native
// handlers throw — translate.
export async function runServedTool(
	tool: AnyStudioAgentTool,
	args: Record< string, unknown >,
	context: { onProgress?: ( message: string ) => void; signal?: AbortSignal } = {},
	checks?: AfterChecks
) {
	let notes: string[] = [];
	const run = () => tool.rawHandler( args as never, context );
	try {
		const result = await ( checks && checksSiteChanges( tool )
			? checks.run(
					tool.name,
					args,
					{
						surface: 'mcp',
						signal: context.signal,
						onNotes: ( found ) => {
							notes = found;
						},
					},
					run
			  )
			: run() );
		return {
			content: notes.length
				? [ ...result.content, { type: 'text' as const, text: formatCallNotes( notes ) } ]
				: result.content,
			structuredContent: result.structuredContent,
			_meta: result._meta,
			isError: false,
		};
	} catch ( error ) {
		const message = error instanceof Error ? error.message : String( error );
		return {
			content: [
				{
					type: 'text' as const,
					text: notes.length ? `${ message }\n${ formatCallNotes( notes ) }` : message,
				},
			],
			isError: true,
		};
	}
}
