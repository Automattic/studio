import { isNetworkError } from '@studio/common/lib/network-utils';
import { reportHandledError } from 'cli/lib/error-reporting';
import { AfterChecks, checksSiteChanges, formatCallNotes } from '@studio/agent/node';
import type { AnyStudioAgentTool } from '@studio/agent/node';

// The mistake in Studio's own code behind a failure, if there is one. A tool throws a plain
// `Error` to tell the agent what went wrong, such as a site that does not exist or a command
// that failed, often around the error it caught. These types come from a bug instead.
function findBug( error: unknown ): Error | undefined {
	for (
		let depth = 0;
		error instanceof Error && depth < 5;
		depth++, error = ( error as { cause?: unknown } ).cause
	) {
		const isBug =
			error instanceof TypeError || error instanceof ReferenceError || error instanceof RangeError;
		// `fetch()` also throws a `TypeError` when the connection is lost while it reads the response.
		const isLostConnection = isNetworkError( error ) || error.message === 'terminated';
		if ( isBug && ! isLostConnection ) {
			return error;
		}
	}
	return undefined;
}

// Runs a served tool for an MCP call. MCP wants `{content, isError}`; pi-native
// handlers throw — translate.
export async function runServedTool(
	tool: AnyStudioAgentTool,
	args: Record< string, unknown >,
	{
		client,
		traceparent,
		...context
	}: {
		onProgress?: ( message: string ) => void;
		signal?: AbortSignal;
		// The agent app that called, and the trace its call is part of, for a report of a bug.
		client?: string;
		traceparent?: string;
	} = {},
	checks?: AfterChecks
) {
	let notes: string[] = [];
	const run = () => tool.rawHandler( args as never, context );
	try {
		const result = await ( checks && checksSiteChanges( tool, args )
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
		const bug = findBug( error );
		if ( bug ) {
			reportHandledError( bug, {
				tags: { mcp_tool: tool.name, ...( client ? { mcp_client: client } : {} ) },
				traceparent,
			} );
		}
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
