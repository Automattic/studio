import { resolveExternalTools, type ExternalToolsOptions } from '@studio/agent/node/tools';
import type { StudioAgentHost } from '@studio/agent/core/host';
import type { AnyStudioAgentTool } from '@studio/agent/core/tools/define-tool';
import type { StudioAgentTurnConfig, StudioAgentTurnHandle } from './runtime';
import type { CreateStudioSessionOptions } from './sessions/pi-session';
import type { SessionManager } from '@earendil-works/pi-coding-agent';

export interface StudioAgent {
	// Runs one turn of a conversation: the prompt, the model's tool calls, its answer.
	runTurn( config: StudioAgentTurnConfig ): StudioAgentTurnHandle;
	// Studio's tools for an agent that runs them itself, such as one connected to an
	// MCP server, with studio_instructions to give it the prompt and the skills.
	tools( options?: ExternalToolsOptions ): AnyStudioAgentTool[];
	// The conversation files turns are recorded in.
	sessions: {
		create( options?: CreateStudioSessionOptions ): Promise< SessionManager >;
		open( filePath: string ): Promise< SessionManager >;
		list( directory: string ): Promise< string[] >;
	};
}

// Starts a turn once the runtime is loaded. The runtime brings all of pi, which a host that only
// serves the tools, such as `studio mcp`, never needs.
function startTurn( host: StudioAgentHost, config: StudioAgentTurnConfig ): StudioAgentTurnHandle {
	let started: StudioAgentTurnHandle | undefined;
	const turn = import( './runtime' ).then( ( { runStudioAgentTurn } ) => {
		started = runStudioAgentTurn( host, config );
		return started;
	} );
	return {
		result: turn.then( ( { result } ) => result ),
		steer: async ( text, images ) => ( await turn ).steer( text, images ),
		interrupt: async () => ( await turn ).interrupt(),
		hasTool: ( name ) => started?.hasTool( name ) ?? false,
	};
}

export function createAgent( { host }: { host: StudioAgentHost } ): StudioAgent {
	return {
		runTurn: ( config ) => startTurn( host, config ),
		tools: ( options ) => resolveExternalTools( host, options ),
		sessions: {
			create: async ( options ) =>
				( await import( './sessions/pi-session' ) ).createStudioSession( host.sitesRoot, options ),
			open: async ( filePath ) =>
				( await import( './sessions/pi-session' ) ).openStudioSession( host.sitesRoot, filePath ),
			list: async ( directory ) =>
				( await import( './sessions/pi-session' ) ).listStudioSessionFiles( directory ),
		},
	};
}
