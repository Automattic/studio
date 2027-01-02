import { Type, type Static, type TObject, type TProperties } from 'typebox';
import type { AgentTool, AgentToolUpdateCallback } from '@earendil-works/pi-agent-core';
import type { DesignQuestion } from '@studio/agent/core/design-rounds';
import type { StudioAgentHost } from '@studio/agent/core/host';
import type { TracksAiIdentity } from '@studio/common/lib/record-tracks-event';
import type { StudioChatArtifactWidgetDraft } from '@studio/agent/protocol/chat-artifacts';
import type { StudioToolProgressUpdate } from '@studio/agent/protocol/tool-progress';
import type { LiveSiteAccess } from '@studio/providers';

/**
 * Tool authors throw on failure; pi's loop catches and produces a tool-result
 * with `isError: true`. A definition runs once bound to a host (`bindTool`);
 * the bound tool's `rawHandler` lets `studio mcp` dispatch external calls
 * without pi's `{content, details}` wrapping.
 */

interface ToolTextContent {
	type: 'text';
	text: string;
}

interface ToolImageContent {
	type: 'image';
	data: string;
	mimeType: string;
}

type ToolContent = ToolTextContent | ToolImageContent;

export interface ToolResult {
	content: ToolContent[];
	studioArtifacts?: StudioChatArtifactWidgetDraft[];
	// Data for the host's MCP App, kept out of the model's context. Not
	// `structuredContent`: Claude Code gives that to the model instead of `content`.
	_meta?: Record< string, unknown >;
	// The result as data, for a tool with an `outputSchema`. It says the same as `content`: an
	// MCP client gives the model one or the other.
	structuredContent?: Record< string, unknown >;
	// Work the tool leaves running after it returns, settling with an optional
	// report for the agent. A runtime that cannot wait for it later awaits it
	// before answering.
	pending?: Promise< string | undefined >;
	// Data for the app alongside the result, such as an edit's diff.
	details?: Record< string, unknown >;
	// Ends the turn after this call. Pi only stops when every call of the batch asks for it.
	terminate?: boolean;
}

export interface StudioToolResultDetails {
	studioArtifacts?: StudioChatArtifactWidgetDraft[];
	pending?: Promise< string | undefined >;
}

export interface ToolContext {
	host: StudioAgentHost;
	onProgress: ( message: string, update?: boolean ) => void;
	// Aborts when the caller cancels the call. A tool passes it to the work that can stop.
	signal?: AbortSignal;
	// The agent session calling the tool, for the Tracks events its change records; absent until
	// an MCP client is known.
	tracks?: TracksAiIdentity;
	// The live site the chat works on, which the tools that change a site reach through `openSite`.
	liveSite?: LiveSiteAccess;
	// Asks the calling agent a design question, in a step that can wait for its answer.
	askAgent?: ( question: DesignQuestion ) => Promise< string >;
}

// What a caller of a bound tool passes; the host is already bound.
type CallContext = Partial< Pick< ToolContext, 'onProgress' | 'signal' > >;

export type ToolHandler< TProps extends TProperties > = (
	args: Static< TObject< TProps > >,
	context: ToolContext
) => Promise< ToolResult >;

// One-line snippet for the prompt's tool list, the way pi's own tools declare
// it: the system prompt is assembled from the registered tools, so a tool is
// documented where it is defined.
interface ToolPromptOptions {
	promptSnippet?: string;
}

// What a call can change, for hosts that ask the user before running a tool
// (MCP tool annotations). Hosts run read-only tools, and those that neither
// destroy data nor reach beyond this machine, without asking. Every tool
// declares all three, as OpenAI's plugin review requires.
export interface ToolAnnotations {
	readOnlyHint: boolean;
	destructiveHint: boolean;
	openWorldHint: boolean;
}

export const READ_ONLY: ToolAnnotations = {
	readOnlyHint: true,
	destructiveHint: false,
	openWorldHint: false,
};
// Reads only, including from WordPress.com.
export const REMOTE_READ: ToolAnnotations = { ...READ_ONLY, openWorldHint: true };
// Changes only this machine, without deleting or overwriting the user's work.
export const LOCAL_CHANGE: ToolAnnotations = {
	readOnlyHint: false,
	destructiveHint: false,
	openWorldHint: false,
};
// Changes something beyond this machine, without deleting or overwriting the user's work.
export const REMOTE_CHANGE: ToolAnnotations = { ...LOCAL_CHANGE, openWorldHint: true };
// Can delete or overwrite the user's work on this machine.
export const LOCAL_OVERWRITE: ToolAnnotations = { ...LOCAL_CHANGE, destructiveHint: true };
// Can delete or overwrite the user's work, on this machine or beyond it.
export const REMOTE_OVERWRITE: ToolAnnotations = {
	readOnlyHint: false,
	destructiveHint: true,
	openWorldHint: true,
};

// A confirmation card, in the user's language.
export interface ToolConfirmation {
	question: string;
	// Each target and each consequence, one per line.
	details?: string[];
}

export interface ToolOptions< TProps extends TProperties = TProperties > extends ToolPromptOptions {
	// A short name for people, which agent apps show in place of the tool's name (MCP `title`).
	// For the tools a person asks for or approves, not for the agent's own steps. A function, so
	// that it is translated when the tools are listed.
	title?: () => string;
	// The shape of the tool's `structuredContent`, for MCP clients that call tools from code.
	// A client rejects a result that does not match it, so require only what is always there.
	outputSchema?: TObject;
	annotations: ToolAnnotations;
	// Whether this call only reads, for a tool whose calls don't all change something.
	readsOnly?( args: Static< TObject< TProps > > ): boolean;
	// What the user approves before the tool runs, or nothing when this call needs no approval.
	// Studio Code shows it on a card unless Auto is on, and `studio mcp` in a client that shows
	// forms. `createdSites` are the paths of the sites the turn itself created.
	confirmation?(
		args: Static< TObject< TProps > >,
		host: StudioAgentHost,
		createdSites?: ReadonlySet< string >
	): Promise< ToolConfirmation | undefined >;
	// The tool renders the site, so it runs only once the pending work of
	// earlier tools, such as images still being generated, has settled.
	settlesPendingWork?: boolean;
}

// A tool as defined: everything but the host it runs against.
export interface StudioToolDefinition< TProps extends TProperties = TProperties >
	extends ToolOptions< TProps > {
	name: string;
	description: string;
	label: string;
	parameters: TObject< TProps >;
	// Method syntax, so definitions with different arguments share one list.
	handler( args: Static< TObject< TProps > >, context: ToolContext ): Promise< ToolResult >;
}

// A tool bound to a host, ready for pi or an MCP call.
export type StudioAgentTool< TProps extends TProperties = TProperties > = AgentTool<
	TObject< TProps >
> &
	ToolOptions< TProps > & {
		rawHandler: (
			args: Static< TObject< TProps > >,
			context?: CallContext
		) => Promise< ToolResult >;
	};

// Tool registries are heterogeneous: each entry has a different TypeBox
// argument schema, but callers operate on them uniformly by name.
export interface AnyStudioAgentTool {
	name: string;
	description: string;
	label: string;
	parameters: unknown;
	rawHandler: ( args: never, context?: CallContext ) => Promise< ToolResult >;
	execute: (
		toolCallId: string,
		params: never,
		signal?: AbortSignal,
		onUpdate?: AgentToolUpdateCallback
	) => Promise< { content: ToolContent[]; details?: unknown; terminate?: boolean } >;
	prepareArguments?: ( args: unknown ) => unknown;
	executionMode?: unknown;
	promptSnippet?: string;
	settlesPendingWork?: boolean;
	title?: () => string;
	outputSchema?: unknown;
	annotations: ToolAnnotations;
	readsOnly?: ( args: never ) => boolean;
	confirmation?: (
		args: never,
		host: StudioAgentHost,
		createdSites?: ReadonlySet< string >
	) => Promise< ToolConfirmation | undefined >;
}

export function defineTool< TProps extends TProperties >(
	name: string,
	description: string,
	properties: TProps,
	handler: ToolHandler< TProps >,
	options: ToolOptions< TProps >
): StudioToolDefinition< TProps > {
	return {
		name,
		description,
		parameters: Type.Object( properties ),
		label: name,
		...( options.promptSnippet ? { promptSnippet: options.promptSnippet } : {} ),
		...( options.settlesPendingWork ? { settlesPendingWork: true } : {} ),
		...( options.title ? { title: options.title } : {} ),
		...( options.outputSchema ? { outputSchema: options.outputSchema } : {} ),
		annotations: options.annotations,
		...( options.readsOnly ? { readsOnly: options.readsOnly } : {} ),
		...( options.confirmation ? { confirmation: options.confirmation } : {} ),
		handler,
	};
}

export function bindTool< TProps extends TProperties >(
	{ handler, ...tool }: StudioToolDefinition< TProps >,
	host: StudioAgentHost,
	tracks?: TracksAiIdentity,
	liveSite?: LiveSiteAccess
): StudioAgentTool< TProps > {
	return {
		...tool,
		rawHandler: ( args, context ) =>
			handler( args, {
				host,
				tracks,
				liveSite,
				onProgress: context?.onProgress ?? ( () => {} ),
				signal: context?.signal,
			} ),
		execute: async ( _toolCallId, params, signal, onUpdate ) => {
			const context: ToolContext = {
				host,
				tracks,
				liveSite,
				signal,
				onProgress: ( message, update ) => {
					const details: StudioToolProgressUpdate = { studioProgress: { message, update } };
					onUpdate?.( { content: [], details } );
				},
			};
			const result = await handler( params as never, context );
			const details: StudioToolResultDetails | undefined =
				result.details || result.studioArtifacts?.length || result.pending
					? { ...result.details, studioArtifacts: result.studioArtifacts, pending: result.pending }
					: undefined;
			return {
				content: result.content,
				details,
				...( result.terminate ? { terminate: true } : {} ),
			};
		},
	};
}
