import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import {
	CLIENT_CAPABILITIES_META_KEY,
	CLIENT_INFO_META_KEY,
	McpServer,
	ResourceNotFoundError,
	TRACEPARENT_META_KEY,
	inputRequired,
	inputResponse,
	type ClientCapabilities,
	type Implementation,
	type ServerContext,
	type Tool,
	type Transport,
} from '@modelcontextprotocol/server';
import { SKILLS_EXTENSION_ID, SkillsExtension } from '@modelcontextprotocol/server/ext/skills';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import {
	bindTool,
	createAgent,
	type AnyStudioAgentTool,
	type DesignTracksContext,
	type HostSkills,
	type StudioAgent,
	type StudioAgentHost,
} from '@studio/agent/node';
import { type TSchema } from 'typebox';
import { Value } from 'typebox/value';
import { designPickerPage, MCP_APP_MIME_TYPE } from 'cli/ai/runtimes/mcp/design-picker';
import { mcpAgentHost, stopSyncs } from 'cli/ai/runtimes/mcp/host';
import { type AppPage, createLibraryTools, libraryPage } from 'cli/ai/runtimes/mcp/library';
import { runServedTool } from 'cli/ai/runtimes/mcp/served-tool';
import {
	getServedSkill,
	listServedSkills,
	listServedUserSkills,
	readServedSkillFile,
	servedStudioSkills,
} from 'cli/ai/runtimes/mcp/skills';
import { createMcpUpdateNotice } from 'cli/ai/runtimes/mcp/update-notice';
import { recordTracksEvent, TRACKS_EVENTS } from 'cli/lib/tracks';

interface ClientSupport {
	// Renders MCP Apps, such as the design picker.
	apps: boolean;
	// Shows a local image in its conversation only from a file:// link; Claude's
	// desktop app blocks those and opens a bare path in its side panel instead.
	fileImageLinks: boolean;
	// Shows the user a form and returns the answer, which is how a tool asks before it deletes
	// or overwrites.
	forms: boolean;
	// Makes images with a tool of its own, on the user's plan, which the
	// runbooks use when generate_images is left out.
	ownImageTool: boolean;
	// Offers the skills this server serves and loads them itself. A host need not declare the
	// Skills extension, so one that asks for the skills counts too.
	skills: boolean;
	// Gets wpcom_request, which reaches any WordPress.com endpoint. OpenAI's plugin
	// review asks for a tool per operation instead, so Codex goes without it for now.
	wpcomRequest: boolean;
}

function describeClient( info?: Implementation, capabilities?: ClientCapabilities ): ClientSupport {
	const codex = info?.name === 'codex-mcp-client';
	const extensions = capabilities?.extensions;
	const elicitation = capabilities?.elicitation;
	return {
		// Codex renders MCP Apps without declaring the extension.
		apps: codex || Boolean( extensions?.[ 'io.modelcontextprotocol/ui' ] ),
		fileImageLinks: codex,
		// A client that declares elicitation without a mode has forms.
		forms: Boolean( elicitation && ( elicitation.form || ! elicitation.url ) ),
		ownImageTool: codex,
		skills: Boolean( extensions?.[ SKILLS_EXTENSION_ID ] ),
		wpcomRequest: ! codex,
	};
}

interface ServedTool {
	tool: AnyStudioAgentTool;
	// What the tools list adds to the tool, such as the MCP App page it opens.
	listing?: Record< string, unknown >;
}

function createTools(
	agent: StudioAgent,
	host: StudioAgentHost,
	client: ClientSupport,
	imageGeneration: boolean,
	hostSkills?: HostSkills,
	tracks?: DesignTracksContext
): ServedTool[] {
	const picker = client.apps ? designPickerPage() : null;
	const tools = agent.tools( {
		imageGeneration: imageGeneration && ! client.ownImageTool,
		canAskUser: true,
		imageLink: ( file ) => ( client.fileImageLinks ? pathToFileURL( file ).href : file ),
		picker: Boolean( picker ),
		hostSkills,
		tracks,
		wpcomRequest: client.wpcomRequest,
	} );
	const library = client.apps ? libraryPage() : null;
	return [
		...tools.map( ( tool ) => ( {
			tool,
			listing:
				picker && tool.name === 'present_design_options'
					? { _meta: { ui: { resourceUri: picker.uri } } }
					: undefined,
		} ) ),
		...( library
			? createLibraryTools( library.uri ).map( ( { tool, listing } ) => ( {
					tool: bindTool( tool, host ) as AnyStudioAgentTool,
					listing,
			  } ) )
			: [] ),
	];
}

// The MCP App pages that are built: the design picker and the WordPress library.
function appPages(): AppPage[] {
	return [ designPickerPage(), libraryPage() ].filter( ( page ) => page !== null );
}

// The trace a request is part of, when its client says so (W3C Trace Context).
function traceparentOf( meta?: Record< string, unknown > ): string | undefined {
	const traceparent = meta?.[ TRACEPARENT_META_KEY ];
	return typeof traceparent === 'string' ? traceparent : undefined;
}

// The skills for hosts with the Skills extension: the ones users ask Studio for directly, and
// the user's own for all sites.
function serveSkills( mcp: McpServer, onRequest: ( context: ServerContext ) => void ) {
	new SkillsExtension( {
		source: {
			list: async ( _params, context ) => {
				onRequest( context );
				return { skills: await listServedSkills() };
			},
			get: async ( uri, context ) => {
				onRequest( context );
				return getServedSkill( uri );
			},
			read: readServedSkillFile,
		},
	} ).attach( mcp );
}

// What a request on the 2026-07-28 revision says about its client. The SDK types the envelope
// without its keys.
interface ClientEnvelope {
	[ CLIENT_INFO_META_KEY ]?: Implementation;
	[ CLIENT_CAPABILITIES_META_KEY ]?: ClientCapabilities;
}

// How long a client on the 2026-07-28 revision may keep an answer before it asks again. A page's
// URI holds a hash of its content, so the page at a URI never changes. The list of pages, and
// what the server supports, change with a new build of Studio.
const PAGE_CACHE_HINT = { ttlMs: 24 * 60 * 60 * 1000, cacheScope: 'private' } as const;
const BUILD_CACHE_HINT = { ttlMs: 10 * 60 * 1000, cacheScope: 'private' } as const;

// Sends a tool's progress messages to a client that asked for them with a progress token.
function progressReporter( context: ServerContext ): ( ( message: string ) => void ) | undefined {
	const progressToken = context.mcpReq._meta?.progressToken;
	if ( progressToken === undefined ) {
		return undefined;
	}
	let progress = 0;
	return ( message ) =>
		void context.mcpReq
			.notify( {
				method: 'notifications/progress',
				params: { progressToken, progress: ++progress, message },
			} )
			.catch( () => undefined );
}

const CONFIRMATION = 'confirmation';

// Asks the user the tool's question when the client shows forms, on the first round of the
// call. The client then calls again with the answer, and the arguments, so no state is kept.
// Returns what to answer in place of running the tool, if anything.
async function confirmCall(
	tool: AnyStudioAgentTool,
	args: Record< string, unknown >,
	host: StudioAgentHost,
	context: ServerContext
) {
	const answer = inputResponse( context.mcpReq.inputResponses, CONFIRMATION );
	if ( answer.kind === 'elicit' ) {
		return answer.action === 'accept'
			? undefined
			: {
					content: [
						{
							type: 'text' as const,
							text: 'Not approved: the user declined, so nothing was changed. Do not reach the same result another way. Tell the user it was not run, and ask them what they want to do instead.',
						},
					],
			  };
	}
	// A tool that can not word its question, as for a site that does not exist, fails on its own.
	const message = await tool.confirmation?.( args as never, host ).catch( () => undefined );
	return message
		? inputRequired( {
				inputRequests: {
					[ CONFIRMATION ]: inputRequired.elicit( {
						message,
						requestedSchema: { type: 'object', properties: {} },
					} ),
				},
		  } )
		: undefined;
}

interface Session {
	updateInstructions: string;
	updateNotice: ReturnType< typeof createMcpUpdateNotice >;
	agent: StudioAgent;
	host: StudioAgentHost;
	id: string;
	imageGeneration: boolean;
}

// One server for one connection. The tools go through the low-level handlers rather than
// McpServer.registerTool: they depend on the client, and they answer invalid arguments with a
// tool error the model can read. A client on the 2025 revisions names itself once, when it
// connects; one on 2026-07-28 does so in every request.
function createServer( {
	agent,
	host,
	id,
	imageGeneration,
	updateInstructions,
	updateNotice,
}: Session ): McpServer {
	const mcp = new McpServer(
		{ name: 'studio', version: __STUDIO_CLI_VERSION__ },
		{
			instructions: [
				'WordPress Studio builds and manages local WordPress sites, which are available without signing in. Before any WordPress site task, call studio_instructions and follow what it returns. If a tool requires WordPress.com authentication, ask the user to complete sign-in through WordPress Studio, the WordPress library if available, or `studio auth login` in their own terminal. Do not run login for the user or ask for tokens in chat. Retry after the user confirms they are signed in.',
				updateInstructions,
			]
				.filter( Boolean )
				.join( '\n\n' ),
			cacheHints: {
				'server/discover': BUILD_CACHE_HINT,
				'resources/list': BUILD_CACHE_HINT,
				'resources/read': PAGE_CACHE_HINT,
			},
		}
	);
	const server = mcp.server;
	server.registerCapabilities( { tools: { listChanged: true }, resources: {} } );
	let client = describeClient();
	let known = false;
	let tracks: DesignTracksContext | undefined;
	const hostSkills = (): HostSkills | undefined =>
		client.skills
			? {
					studio: servedStudioSkills(),
					user: async () =>
						( await listServedUserSkills() ).map( ( skill ) => skill.frontmatter.name ),
			  }
			: undefined;
	const createClientTools = () =>
		createTools( agent, host, client, imageGeneration, hostSkills(), tracks );
	let tools = createClientTools();

	const pages = appPages();

	const meetClient = ( context?: ServerContext ) => {
		const envelope: ClientEnvelope | undefined = context?.mcpReq.envelope;
		const info = envelope?.[ CLIENT_INFO_META_KEY ] ?? server.getClientVersion();
		const capabilities =
			envelope?.[ CLIENT_CAPABILITIES_META_KEY ] ?? server.getClientCapabilities();
		// A request on 2026-07-28 always states the capabilities, but need not name the client.
		if ( known || ! ( info || capabilities ) ) {
			return;
		}
		known = true;
		client = describeClient( info, capabilities );
		process.env.STUDIO_MCP_CLIENT = info?.name ?? '';
		tracks = {
			ai_session_id: id,
			agent_name: info?.name || 'unknown',
			client: 'studio-mcp',
		};
		tools = createClientTools();
		void recordTracksEvent( TRACKS_EVENTS.MCP_SESSION_START, {
			mcp_apps: client.apps,
		} ).catch( () => undefined );
	};
	server.oninitialized = () => meetClient();

	serveSkills( mcp, ( context ) => {
		meetClient( context );
		if ( client.skills ) {
			return;
		}
		client.skills = true;
		tools = createClientTools();
		// studio_instructions no longer lists Studio's skills, which the host now shows itself.
		if ( servedStudioSkills().length ) {
			void server.sendToolListChanged().catch( () => undefined );
		}
	} );

	// The MCP App pages, for a client that renders MCP Apps. Like the tools, they go through the
	// low-level handlers, so that a request for a page can be the first to say what the client is.
	server.setRequestHandler( 'resources/list', async ( _request, context ) => {
		meetClient( context );
		return {
			resources: client.apps
				? pages.map( ( { uri, name, _meta } ) => ( {
						uri,
						name,
						mimeType: MCP_APP_MIME_TYPE,
						_meta,
				  } ) )
				: [],
		};
	} );
	server.setRequestHandler( 'resources/templates/list', async () => ( { resourceTemplates: [] } ) );
	server.setRequestHandler( 'resources/read', async ( request, context ) => {
		meetClient( context );
		const page = client.apps && pages.find( ( { uri } ) => uri === request.params.uri );
		if ( ! page ) {
			throw new ResourceNotFoundError( request.params.uri );
		}
		const { uri, text, _meta } = page;
		return { contents: [ { uri, mimeType: MCP_APP_MIME_TYPE, text, _meta } ] };
	} );

	server.setRequestHandler( 'tools/list', async ( _request, context ) => {
		meetClient( context );
		return {
			tools: tools.map( ( { tool, listing } ) => ( {
				name: tool.name,
				title: tool.title?.(),
				description: tool.description,
				inputSchema: tool.parameters as unknown as Tool[ 'inputSchema' ],
				...( tool.outputSchema
					? { outputSchema: tool.outputSchema as Tool[ 'outputSchema' ] }
					: {} ),
				annotations: tool.annotations,
				...listing,
			} ) ),
		};
	} );

	server.setRequestHandler( 'tools/call', async ( request, context ) => {
		meetClient( context );
		const tool = tools.find( ( served ) => served.tool.name === request.params.name )?.tool;
		if ( ! tool ) {
			throw new Error( `Unknown tool: ${ request.params.name }` );
		}
		const args = request.params.arguments ?? {};
		const schema = tool.parameters as TSchema;
		if ( ! Value.Check( schema, args ) ) {
			const problems = [ ...Value.Errors( schema, args ) ]
				.slice( 0, 3 )
				.map( ( error ) => `${ error.instancePath || 'arguments' } ${ error.message }` );
			return {
				content: [
					{
						type: 'text' as const,
						text: `Invalid arguments for ${ tool.name }: ${ problems.join( '; ' ) }.`,
					},
				],
				isError: true,
			};
		}
		const unconfirmed = client.forms && ( await confirmCall( tool, args, host, context ) );
		if ( unconfirmed ) {
			return unconfirmed;
		}
		const result = await runServedTool( tool, args, {
			onProgress: progressReporter( context ),
			signal: context.mcpReq.signal,
			client: tracks?.agent_name,
			traceparent: traceparentOf( request.params._meta ),
		} );
		const notice = await updateNotice.forToolResult();
		return notice
			? { ...result, content: [ ...result.content, { type: 'text' as const, text: notice } ] }
			: result;
	} );

	return mcp;
}

// Serves one client, over the process's stdio unless given another transport.
export async function serveMcp( transport?: Transport ) {
	const host = mcpAgentHost;
	const updateNotice = createMcpUpdateNotice( __STUDIO_CLI_VERSION__ );
	const session: Session = {
		updateNotice,
		updateInstructions: await updateNotice.instructions(),
		agent: createAgent( { host } ),
		host,
		id: randomUUID(),
		// Renewing the image provider's credential can fail, as when an agent app's sandbox keeps
		// the CLI from writing to ~/.studio: serve without image generation rather than not at all.
		imageGeneration: Boolean( await host.imageGenerator?.().catch( () => undefined ) ),
	};
	// The client picks the protocol revision when it connects. One that asks which revisions
	// the server has gets a server of its own for the answer, hence a server per call.
	return serveStdio( () => createServer( session ), { transport } );
}

export async function startMcpStdioServer(): Promise< void > {
	// Tells this process's events, and those of the processes it starts, apart
	// from terminal use. The plugin's MCP config sets STUDIO_PLUGIN_ID.
	process.env.STUDIO_TRACKS_ORIGIN = 'studio-mcp';
	const connection = await serveMcp();
	const shutdown = async () => {
		stopSyncs();
		await connection.close();
		process.exit( 0 );
	};
	process.on( 'SIGINT', shutdown );
	process.on( 'SIGTERM', shutdown );
}
