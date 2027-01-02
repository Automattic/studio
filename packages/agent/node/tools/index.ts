import '@studio/agent/node/platform';
import {
	bindConversationTools,
	bindStudioTools,
	bindWorkOfArtTools,
	type ConversationToolsOptions,
	type StudioToolsOptions,
} from '@studio/agent/core/tools';
import { composeSectionsTool } from '@studio/agent/core/tools/compose-sections';
import { bindTool } from '@studio/agent/core/tools/define-tool';
import { domainChangeTool, domainLookupTool } from '@studio/agent/core/tools/domains';
import { generateImagesTool } from '@studio/agent/core/tools/generate-images';
import { inspectDesignTool } from '@studio/agent/core/tools/inspect-design';
import { auditPerformanceTool } from '@studio/agent/core/tools/need-for-speed';
import { offerNewChatTool } from '@studio/agent/core/tools/offer-new-chat';
import { pickDesignTool } from '@studio/agent/core/tools/pick-design';
import { createPresentDesignOptionsTool } from '@studio/agent/core/tools/present-design-options';
import { auditSeoTool } from '@studio/agent/core/tools/rank-me-up';
import { refreshBrowserTool } from '@studio/agent/core/tools/refresh-browser';
import { scaffoldThemeTool } from '@studio/agent/core/tools/scaffold-theme';
import { sendFeedbackTool } from '@studio/agent/core/tools/send-feedback';
import { takeScreenshotTool } from '@studio/agent/core/tools/take-screenshot';
import { validateBlocksTool } from '@studio/agent/core/tools/validate-blocks';
import { runWpCliTool } from '@studio/agent/core/tools/wp-cli';
import { createWpcomRequestTool } from '@studio/agent/core/tools/wpcom-request';
import { createResultNotes } from '@studio/agent/node/result-notes';
import { createAutomationTools } from '@studio/agent/node/tools/automations';
import { createKnowledgeTools } from '@studio/agent/node/tools/knowledge';
import { createSaveMemoryTool } from '@studio/agent/node/tools/save-memory';
import { createSaveBotSkillTool, saveSkillTool } from '@studio/agent/node/tools/save-skill';
import { createSiteTestTools } from '@studio/agent/node/tools/site-test';
import { createTerminalTools } from '@studio/agent/node/tools/terminal';
import { createPreviewTool } from './create-preview';
import { createSiteTool } from './create-site';
import { deletePreviewTool } from './delete-preview';
import { copySiteTool } from './copy-site';
import { deleteSiteTool } from './delete-site';
import { exportSiteTool } from './export-site';
import { importSiteTool } from './import-site';
import { installTaxonomyScriptsTool } from './install-taxonomy-scripts';
import { listConnectedRemoteSitesTool } from './list-connected-remote-sites';
import { listPreviewsTool } from './list-previews';
import { listSitesTool } from './list-sites';
import { openAnnotationBrowserTool } from './open-annotation-browser';
import { pullSiteTool } from './pull-site';
import { pushSiteTool } from './push-site';
import { createSearchChatsTool } from './search-chats';
import { setSiteTool } from './set-site';
import { getSiteInfoTool } from './site-info';
import { startSiteTool } from './start-site';
import { stopSiteTool } from './stop-site';
import { createStudioInstructionsTool, type HostSkills } from './studio-instructions';
import { updatePreviewTool } from './update-preview';
import type {
	AnyStudioAgentTool,
	StudioToolDefinition,
} from '@studio/agent/core/tools/define-tool';
import type { StudioAgentHost } from '@studio/agent/core/host';
import type { SiteBot } from '@studio/agent/core/system-prompt';

export { withChatArtifactEmission, type StudioToolsOptions } from '@studio/agent/core/tools';

// The tools as defined for `host`.
export function studioToolDefinitions( host: StudioAgentHost ): StudioToolDefinition[] {
	return [
		createSiteTool,
		listSitesTool,
		getSiteInfoTool,
		setSiteTool,
		startSiteTool,
		stopSiteTool,
		deleteSiteTool,
		copySiteTool,
		createPreviewTool,
		listPreviewsTool,
		updatePreviewTool,
		deletePreviewTool,
		runWpCliTool,
		scaffoldThemeTool,
		pickDesignTool,
		composeSectionsTool,
		takeScreenshotTool,
		inspectDesignTool,
		generateImagesTool,
		installTaxonomyScriptsTool,
		auditPerformanceTool,
		auditSeoTool,
		listConnectedRemoteSitesTool,
		createWpcomRequestTool( host.wpcom.payloadsDirectory ),
		domainLookupTool,
		domainChangeTool,
		pushSiteTool,
		pullSiteTool,
		importSiteTool,
		exportSiteTool,
		openAnnotationBrowserTool,
		refreshBrowserTool,
		offerNewChatTool,
		sendFeedbackTool,
	];
}

// The Studio tools, bound to `host`.
export function resolveStudioTools(
	host: StudioAgentHost,
	options: StudioToolsOptions = {}
): AnyStudioAgentTool[] {
	return bindStudioTools( studioToolDefinitions( host ), host, options );
}

function siteTestTools(
	host: StudioAgentHost,
	options: { visionEnabled?: boolean } = {}
): StudioToolDefinition[] {
	const run = host.browserSession?.();
	return run ? createSiteTestTools( run, options ) : [];
}

// The tools of a conversation with the model, with save_skill for the create-skill skill.
export function resolveConversationTools(
	host: StudioAgentHost,
	{
		chatScope,
		bot,
		...options
	}: ConversationToolsOptions & {
		chatScope?: { siteId: string; sessionId: string };
		bot?: SiteBot;
	}
): AnyStudioAgentTool[] {
	const botSkills = bot && ! bot.isStudio ? bot.skills ?? { shared: [], own: [] } : undefined;
	return bindConversationTools( studioToolDefinitions( host ), host, {
		...options,
		botSkills,
		chatTools: [
			...( host.ui && chatScope && ! options.unattended
				? [ createSearchChatsTool( chatScope ) ]
				: [] ),
			// The terminals are on the app's computer, so a live site has none. Nobody watches an
			// unattended run, so nobody could approve what it types.
			...( host.ui?.terminals && ! options.liveSite && ! options.unattended
				? createTerminalTools( host.ui.terminals, {
						onAskUser: options.onAskUser,
						autoMode: options.autoMode === true,
				  } )
				: [] ),
			// The browser opens sites on this computer, so a live site has none.
			...( options.liveSite ? [] : siteTestTools( host, options ) ),
			...( [
				...( bot?.saveMemory ? [ createSaveMemoryTool( bot.saveMemory ) ] : [] ),
				...( bot?.knowledge ? createKnowledgeTools( bot.knowledge ) : [] ),
				...( bot?.automations
					? createAutomationTools(
							bot.automations,
							options.unattended ? undefined : options.onAskUser
					  )
					: [] ),
			] as StudioToolDefinition[] ),
		],
		skillTools: botSkills
			? bot?.saveSkill
				? [ createSaveBotSkillTool( bot.saveSkill ) ]
				: []
			: [ saveSkillTool ],
	} );
}

export interface ExternalToolsOptions
	extends Pick<
		StudioToolsOptions,
		'imageGeneration' | 'wpcomRequest' | 'canAskUser' | 'tracks' | 'imageLink'
	> {
	// The host shows present_design_options' options as a clickable picker (an MCP App).
	picker?: boolean;
	// The skills the host offers and loads itself: studio_instructions leaves them to it.
	hostSkills?: HostSkills;
}

// The tools of an agent that runs them itself, such as one connected to `studio
// mcp`: studio_instructions, which hands it the prompt and the skills, and
// Studio's tools, whose results carry the notes and background reports the
// runtime adds in a conversation.
export function resolveExternalTools(
	host: StudioAgentHost,
	{ picker, hostSkills, ...options }: ExternalToolsOptions = {}
): AnyStudioAgentTool[] {
	const tools = [
		...resolveStudioTools( host, options ),
		bindTool( validateBlocksTool, host ),
		...siteTestTools( host ).map( ( tool ) => bindTool( tool, host ) ),
		bindTool(
			createPresentDesignOptionsTool( {
				imageLink: options.imageLink,
				picker,
				tracks: options.tracks,
			} ),
			host
		),
		...bindWorkOfArtTools( host, options ),
	] as AnyStudioAgentTool[];
	const notes = createResultNotes();
	return [ bindTool( createStudioInstructionsTool( tools, hostSkills ), host ), ...tools ].map(
		( tool ) => ( {
			...tool,
			rawHandler: async ( args: never, context ) => {
				const result = await tool.rawHandler( args, context );
				const text = result.content.map( ( part ) => ( part.type === 'text' ? part.text : '' ) );
				const site = await siteNamed( host, args );
				const added = [
					site && ( await notes( site.path, text.join( '\n' ) ) ),
					await result.pending,
				]
					.filter( Boolean )
					.join( '\n' );
				return {
					...result,
					content: added ? [ ...result.content, { type: 'text', text: added } ] : result.content,
					pending: undefined,
				};
			},
		} )
	) as AnyStudioAgentTool[];
}

// The site a call names, if any.
async function siteNamed( host: StudioAgentHost, args: { nameOrPath?: unknown } ) {
	if ( typeof args.nameOrPath !== 'string' ) {
		return undefined;
	}
	return host.sites.resolve( args.nameOrPath ).catch( () => undefined );
}
