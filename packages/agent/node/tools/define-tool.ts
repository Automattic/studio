import { Type, type Static, type TObject, type TProperties } from 'typebox';
import type {
	AgentTool,
	AgentToolParams,
	AgentToolUpdateCallback,
} from '@earendil-works/pi-agent-core';
import type { TracksAiIdentity } from '@studio/common/lib/record-tracks-event';
import type { StudioChatArtifactWidgetDraft } from '@studio/agent/protocol/chat-artifacts';
import type { StudioToolProgressUpdate } from '@studio/agent/protocol/tool-progress';
import type { StudioAgentHost } from '@studio/agent/node/host';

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
	structuredContent?: Record< string, unknown >;
	// Ends the turn after this call, as Pi's AgentToolResult.terminate does.
	terminate?: boolean;
	studioArtifacts?: StudioChatArtifactWidgetDraft[];
	// Data for the host's MCP App, kept out of the model's context. Not
	// `structuredContent`: Claude Code gives that to the model instead of `content`.
	_meta?: Record< string, unknown >;
	// Work the tool leaves running after it returns, settling with an optional
	// report for the agent. A runtime that cannot wait for it later awaits it
	// before answering.
	pending?: Promise< string | undefined >;
	// The files that work writes, as paths in their site: a call naming one
	// waits for the work.
	pendingFiles?: string[];
	// The folder of the site pendingFiles are paths in.
	pendingFolder?: string;
	// Data for the app alongside the result, such as an edit's diff.
	details?: Record< string, unknown >;
}

export interface StudioToolResultDetails {
	studioArtifacts?: StudioChatArtifactWidgetDraft[];
	pending?: Promise< string | undefined >;
	pendingFiles?: string[];
	pendingFolder?: string;
}

interface ToolContext {
	host: StudioAgentHost;
	liveSite?: import('@studio/providers').LiveSiteAccess;
	onProgress: ( message: string, update?: boolean ) => void;
	/** Aborted when the turn is stopped, so a tool that waits stops waiting. */
	signal?: AbortSignal;
	// The agent session calling the tool, for the Tracks events its change records; absent until
	// an MCP client is known.
	tracks?: TracksAiIdentity;
}

// What a caller of a bound tool passes; the host is already bound.
type CallContext = Partial< Pick< ToolContext, 'onProgress' | 'signal' > >;

interface ToolListing {
	promptSnippet?: string;
	title?: () => string;
	outputSchema?: TObject;
	confirmation?( args: never, host: StudioAgentHost ): Promise< string >;
}

export type ToolHandler< TProps extends TProperties > = (
	args: Static< TObject< TProps > >,
	context: ToolContext
) => Promise< ToolResult >;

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

// What the agent running Studio's tools (Studio Code, an MCP client) can do.
// Each tool decides from it whether and how it appears there.
export interface StudioToolsOptions {
	liveSite?: ToolContext[ 'liveSite' ];
	wpcomRequest?: boolean;
	// The agent has a shell whose `wp` runs Studio's WP-CLI (Studio Code's Bash).
	shell?: boolean;
	// Studio can generate images, and the agent has no image tool of its own.
	imageGeneration?: boolean;
	// False for models that cannot view images. Defaults to true.
	visionEnabled?: boolean;
	// How a local image is linked in the agent's reply so the host shows it to the user.
	// Set by hosts without Studio's chat UI, which shows images as chat artifacts instead.
	imageLink?: ( file: string ) => string;
	// The agent session the tools record Tracks events for, such as the preview
	// tools' through the host. Absent until an MCP client is known.
	tracks?: TracksAiIdentity;
}

export interface ToolOptions extends ToolListing {
	annotations: ToolAnnotations;
	// The tool as it appears to an agent, or undefined where it does not.
	// Without it the tool appears everywhere as defined.
	forHost?: (
		options: StudioToolsOptions,
		host: StudioAgentHost
	) => StudioToolDefinition | undefined;
	// The tool renders the site, so it runs only once the pending work of
	// earlier tools, such as images still being generated, has settled.
	settlesPendingWork?: boolean;
	// The tool starts without waiting for the pending work of earlier tools on
	// the files a call names: its own calls wait for the work they need.
	startsAtOnce?: boolean;
	// What the agent does next depends on what Studio knows of the site the
	// call makes or starts, so its result waits for Studio's checks of the
	// call, the site's facts among them, which otherwise come with the next.
	reportsChecks?: boolean;
	// The tool reads the sites, as a render does, and changes none of them,
	// though it writes files of its own (its captures): Studio's checks of what
	// a call changed have nothing to check after it.
	changesNoSite?: boolean;
	// The argument that names the local site a call is about, when it is not
	// `nameOrPath`: notes on the result, such as the site's facts, are about it.
	siteParam?: string;
}

// A tool as defined: everything but the host it runs against.
export interface StudioToolDefinition< TProps extends TProperties = TProperties >
	extends ToolOptions {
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
	Omit< ToolOptions, 'forHost' > & {
		rawHandler: (
			args: Static< TObject< TProps > >,
			context?: CallContext
		) => Promise< ToolResult >;
	};

// Tool registries are heterogeneous: each entry has a different TypeBox
// argument schema, but callers operate on them uniformly by name.
export interface AnyStudioAgentTool extends ToolListing {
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
	settlesPendingWork?: boolean;
	startsAtOnce?: boolean;
	reportsChecks?: boolean;
	changesNoSite?: boolean;
	annotations: ToolAnnotations;
	siteParam?: string;
}

// What Studio's checks of a call read of the tool, which any tool Studio Code
// runs may declare: Studio's own, Pi's, a subagent.
export type CheckedToolOptions = Partial<
	Pick<
		AnyStudioAgentTool,
		'annotations' | 'settlesPendingWork' | 'startsAtOnce' | 'reportsChecks' | 'changesNoSite'
	>
>;

export function defineTool< TProps extends TProperties >(
	name: string,
	description: string,
	properties: TProps,
	handler: ToolHandler< TProps >,
	options: Omit< ToolOptions, 'confirmation' > & {
		confirmation?( args: Static< TObject< TProps > >, host: StudioAgentHost ): Promise< string >;
	}
): StudioToolDefinition< TProps > {
	return {
		name,
		description,
		parameters: Type.Object( properties ),
		label: name,
		...( options.title ? { title: options.title } : {} ),
		...( options.outputSchema ? { outputSchema: options.outputSchema } : {} ),
		...( options.confirmation ? { confirmation: options.confirmation } : {} ),
		...( options.settlesPendingWork ? { settlesPendingWork: true } : {} ),
		...( options.startsAtOnce ? { startsAtOnce: true } : {} ),
		...( options.reportsChecks ? { reportsChecks: true } : {} ),
		...( options.changesNoSite ? { changesNoSite: true } : {} ),
		...( options.forHost ? { forHost: options.forHost } : {} ),
		...( options.siteParam ? { siteParam: options.siteParam } : {} ),
		annotations: options.annotations,
		handler,
	};
}

// A list sent as the JSON text of an array, parsed for each argument whose
// schema takes an array. Models send one so now and then (eval12-13:
// take_screenshot's url as "[\"http://…/\", …]", which passed as a string
// and failed as an address).
function parseJsonLists( parameters: TObject, args: unknown ): unknown {
	if ( ! args || typeof args !== 'object' ) {
		return args;
	}
	const takesArray = ( schema: { type?: unknown; anyOf?: unknown[] } ): boolean =>
		schema.type === 'array' ||
		( schema.anyOf ?? [] ).some( ( member ) => takesArray( member as typeof schema ) );
	const parsed: Record< string, unknown > = { ...args };
	for ( const [ key, schema ] of Object.entries( parameters.properties ) ) {
		const value = parsed[ key ];
		if ( typeof value !== 'string' || ! value.trim().startsWith( '[' ) || ! takesArray( schema ) ) {
			continue;
		}
		try {
			const list: unknown = JSON.parse( value );
			if ( Array.isArray( list ) ) {
				parsed[ key ] = list;
			}
		} catch {
			// Not JSON: the string as sent.
		}
	}
	return parsed;
}

export function bindTool< TProps extends TProperties >(
	{ handler, forHost: _forHost, ...tool }: StudioToolDefinition< TProps >,
	host: StudioAgentHost,
	tracks?: TracksAiIdentity,
	liveSite?: ToolContext[ 'liveSite' ]
): StudioAgentTool< TProps > {
	return {
		...tool,
		prepareArguments: ( args ) =>
			parseJsonLists( tool.parameters, args ) as AgentToolParams< TObject< TProps > >,
		rawHandler: ( args, context ) =>
			handler( args, {
				host,
				tracks,
				liveSite,
				signal: context?.signal,
				onProgress: context?.onProgress ?? ( () => {} ),
			} ),
		execute: async ( _toolCallId, params, signal, onUpdate ) => {
			const context: ToolContext = {
				host,
				signal,
				tracks,
				liveSite,
				onProgress: ( message, update ) => {
					const details: StudioToolProgressUpdate = { studioProgress: { message, update } };
					onUpdate?.( { content: [], details } );
				},
			};
			const result = await handler( params as never, context );
			const details: StudioToolResultDetails | undefined =
				result.details || result.studioArtifacts?.length || result.pending
					? {
							...result.details,
							studioArtifacts: result.studioArtifacts,
							pending: result.pending,
							pendingFiles: result.pendingFiles,
							pendingFolder: result.pendingFolder,
					  }
					: undefined;
			return {
				content: result.content,
				details,
				...( result.terminate ? { terminate: true } : {} ),
			};
		},
	};
}
