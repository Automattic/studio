import { existsSync } from 'node:fs';
import path from 'node:path';
import { emitChatArtifactWidgets } from '@studio/agent/core/chat-artifacts';
import { DESIGN_SYSTEM_PREVIEW_PATH } from '@studio/agent/protocol/chat-artifacts';
import type { AgentToolResult } from '@earendil-works/pi-agent-core';
import type { StudioAgentHost } from '@studio/agent/core/host';

interface FileWritingTool {
	description?: string;
	execute(
		toolCallId: string,
		params: { path?: unknown },
		...rest: unknown[]
	): Promise< AgentToolResult< unknown > >;
}

/**
 * Wraps a file-writing tool so that writing a site's DESIGN.md offers the design
 * system view from the chat.
 */
export function withDesignSystemPreview< TTool extends FileWritingTool >(
	tool: TTool,
	host: StudioAgentHost,
	root: string
): TTool {
	const { ui } = host;
	if ( ! ui ) {
		return tool;
	}
	return {
		...tool,
		description: `${
			tool.description ?? ''
		} After successfully updating a site's DESIGN.md, include [Design System](${ DESIGN_SYSTEM_PREVIEW_PATH }) within a natural sentence describing the result in your final reply.`,
		async execute( toolCallId: string, params: { path?: unknown }, ...rest: unknown[] ) {
			const result = await tool.execute( toolCallId, params, ...rest );
			const filePath = path.resolve( root, String( params.path ) );
			if (
				! result.isError &&
				path.basename( filePath ) === 'DESIGN.md' &&
				existsSync( path.join( path.dirname( filePath ), 'wp-content' ) )
			) {
				await emitChatArtifactWidgets( ui, [
					{ type: 'site-preview', widgetProps: { path: DESIGN_SYSTEM_PREVIEW_PATH } },
				] ).catch( () => undefined );
				return {
					...result,
					content: [
						...result.content,
						{
							type: 'text' as const,
							text: `The updated design system is available at [Design System](${ DESIGN_SYSTEM_PREVIEW_PATH }). Include this link within a natural sentence in your final reply.`,
						},
					],
				};
			}
			return result;
		},
	};
}
