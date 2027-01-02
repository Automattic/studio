import { emitChatArtifactWidgets } from '@studio/agent/core/chat-artifacts';
import { createAskUserQuestionTool, createShowQuestionsTool } from './ask-user-question';
import { composeSectionsTool } from './compose-sections';
import { createConfirmActionTool } from './confirm-action';
import { withConfirmations } from './confirmation';
import { bindTool } from './define-tool';
import { domainChangeTool, domainLookupTool } from './domains';
import { createGenerateImagesTool, generateImagesTool } from './generate-images';
import { createInspectDesignTool, inspectDesignTool } from './inspect-design';
import { auditPerformanceTool } from './need-for-speed';
import { offerNewChatTool } from './offer-new-chat';
import { answerDesignTool, WORK_OF_ART_TOOLS } from './work-of-art';
import { createPickDesignTool, pickDesignTool } from './pick-design';
import { createPresentDesignOptionsTool } from './present-design-options';
import { auditSeoTool } from './rank-me-up';
import { refreshBrowserTool } from './refresh-browser';
import { scaffoldThemeTool } from './scaffold-theme';
import { sendFeedbackTool } from './send-feedback';
import { createSkillTool } from './skill';
import { createTakeScreenshotTool, takeScreenshotTool } from './take-screenshot';
import { createUiControlTools } from './ui-control';
import { createWpCliTool, runWpCliTool } from './wp-cli';
import { WPCOM_REQUEST_TOOL_NAME } from './wpcom-request';
import type {
	AnyStudioAgentTool,
	StudioToolDefinition,
	StudioToolResultDetails,
} from './define-tool';
import type { DesignTracksContext } from '@studio/agent/core/design-tracks';
import type { StudioAgentHost, StudioAgentUi } from '@studio/agent/core/host';
import type { AskUserHandler, ShowQuestionsHandler } from '@studio/agent/core/types';
import type { BotSkills } from '@studio/common/sites/bot-skills';
import type { UserSkill } from '@studio/common/lib/user-skills';
import type { LiveSiteAccess } from '@studio/providers';

// The tools that work on a site wherever it is, in the order the prompt lists them. A runtime on
// a computer adds the ones for the sites on it.
export const SITE_TOOL_DEFINITIONS: StudioToolDefinition[] = [
	runWpCliTool,
	scaffoldThemeTool,
	pickDesignTool,
	composeSectionsTool,
	takeScreenshotTool,
	inspectDesignTool,
	generateImagesTool,
	auditPerformanceTool,
	auditSeoTool,
	domainLookupTool,
	domainChangeTool,
	refreshBrowserTool,
	offerNewChatTool,
	sendFeedbackTool,
];

export interface StudioToolsOptions {
	// Enable generate_images, when the host has an image generator.
	imageGeneration?: boolean;
	// False for models that cannot view images. Defaults to true.
	visionEnabled?: boolean;
	// False leaves out wpcom_request, for hosts that don't accept a tool reaching any
	// WordPress.com endpoint. Defaults to true.
	wpcomRequest?: boolean;
	// Lets pick_design offer options to pick from. Defaults to false.
	canAskUser?: boolean;
	// The agent session the tools record Tracks events for: the design tools, and the preview tools
	// through the host. Absent until an MCP client is known.
	tracks?: DesignTracksContext;
	// How a local image is linked in the agent's reply so the host shows it to the user.
	// Set by hosts without Studio's chat UI, which shows images as chat artifacts instead.
	imageLink?: ( file: string ) => string;
	// The live site the chat works on, when the host opened it: the tools that change a site change
	// it, on its server.
	liveSite?: LiveSiteAccess;
}

export interface ConversationToolsOptions
	extends Pick< StudioToolsOptions, 'imageGeneration' | 'visionEnabled' | 'liveSite' > {
	declinedActions?: Set< string >;
	onAskUser?: AskUserHandler;
	// The host shows AskUserQuestion's questions in the chat: the call ends the turn and the
	// user's next message answers it. Without it, the call waits for `onAskUser`.
	onShowQuestions?: ShowQuestionsHandler;
	// Nobody is there to answer in this run: the agent gets no way to ask a question, and
	// confirm_action stays, declined, so it still stops before what needs approval.
	unattended?: boolean;
	// The user's Auto setting: tools run without their own card, and confirm_action asks about less.
	autoMode?: boolean;
	unlaunchedPreview?: boolean;
	tracks: DesignTracksContext;
	// The user's own skills, for the active site and for all sites, offered next to Studio's.
	userSkills?: UserSkill[];
	botSkills?: BotSkills;
}

// The tools bound to `host`. Visual results show in the conversation
// only when the host has a UI; otherwise they would leak into terminal transcripts.
export function bindStudioTools(
	definitions: StudioToolDefinition[],
	host: StudioAgentHost,
	options: StudioToolsOptions = {}
): AnyStudioAgentTool[] {
	return definitions.flatMap( ( candidate ) => {
		if ( candidate.name === generateImagesTool.name && ! options.imageGeneration ) {
			return [];
		}
		if ( candidate.name === WPCOM_REQUEST_TOOL_NAME && options.wpcomRequest === false ) {
			return [];
		}
		// Only a Studio UI shows the preview it reloads and the card that starts a chat.
		if (
			( candidate.name === refreshBrowserTool.name || candidate.name === offerNewChatTool.name ) &&
			! host.ui
		) {
			return [];
		}
		if ( candidate.name === sendFeedbackTool.name && ! host.sendFeedback ) {
			return [];
		}
		let tool = candidate;
		if ( candidate.name === runWpCliTool.name && options.liveSite ) {
			tool = createWpCliTool( options.liveSite );
		}
		if ( candidate.name === generateImagesTool.name && options.liveSite ) {
			tool = createGenerateImagesTool( true );
		}
		if ( candidate.name === takeScreenshotTool.name ) {
			tool = createTakeScreenshotTool( {
				visionEnabled: options.visionEnabled !== false,
				imageLink: options.imageLink,
				userSeesCapture: Boolean( host.ui ) || Boolean( options.imageLink ),
			} );
		}
		if ( candidate.name === inspectDesignTool.name && options.visionEnabled === false ) {
			tool = createInspectDesignTool( { visionEnabled: false } );
		}
		if ( candidate.name === pickDesignTool.name && ( options.canAskUser || options.tracks ) ) {
			tool = createPickDesignTool( {
				canAskUser: options.canAskUser === true,
				tracks: options.tracks,
			} );
		}
		return [
			withChatArtifactEmission( bindTool( tool, host, options.tracks, options.liveSite ), host.ui ),
		];
	} );
}

// The steps of the work-of-art skill, for a host that has images and model calls.
export function bindWorkOfArtTools(
	host: StudioAgentHost,
	{ tracks, liveSite }: Pick< StudioToolsOptions, 'tracks' | 'liveSite' > = {}
): AnyStudioAgentTool[] {
	return host.completer && host.imageGenerator
		? [ ...WORK_OF_ART_TOOLS, ...( host.agentDesigns ? [ answerDesignTool ] : [] ) ].map(
				( tool ) => bindTool( tool as StudioToolDefinition, host, tracks, liveSite )
		  )
		: [];
}

// The tools of a conversation with the model: Studio's, the questions when the
// user can answer them, and the skills.
export function bindConversationTools(
	definitions: StudioToolDefinition[],
	host: StudioAgentHost,
	{
		onAskUser,
		onShowQuestions,
		declinedActions,
		unattended = false,
		autoMode = false,
		unlaunchedPreview,
		tracks,
		userSkills,
		botSkills,
		chatTools = [],
		skillTools = [],
		...options
	}: ConversationToolsOptions & {
		// The tools a runtime adds for the chat itself, such as the search over the site's other chats.
		chatTools?: StudioToolDefinition[];
		// The tools offered with the skills, such as the one that saves a skill.
		skillTools?: StudioToolDefinition[];
	}
): AnyStudioAgentTool[] {
	// The feedback skill only works through send_feedback.
	const skillTool = createSkillTool(
		host.sendFeedback ? [] : [ 'feedback' ],
		userSkills,
		botSkills
	);
	const canAskUser = Boolean( onAskUser ) && ! unattended;
	const studioTools = bindStudioTools( definitions, host, { ...options, canAskUser, tracks } );
	return [
		...( onAskUser && ! autoMode
			? withConfirmations( studioTools, host, { onAskUser, unattended, declinedActions } )
			: studioTools ),
		...( onAskUser && canAskUser
			? [
					bindTool(
						onShowQuestions
							? createShowQuestionsTool( onShowQuestions )
							: createAskUserQuestionTool( onAskUser ),
						host
					),
			  ]
			: [] ),
		// Every step looks at what the one before painted.
		...( options.imageGeneration && options.visionEnabled !== false
			? bindWorkOfArtTools( host, { tracks, liveSite: options.liveSite } )
			: [] ),
		...chatTools.map( ( tool ) => bindTool( tool, host ) ),
		// Only an app whose UI can be driven, with someone watching it.
		...( host.ui?.control && ! unattended
			? createUiControlTools( {
					onAskUser,
					settings: !! host.ui.settings,
					// As the terminal tools: the terminals are on the app's computer.
					terminals: !! host.ui.terminals && ! options.liveSite,
			  } ).map( ( tool ) => bindTool( tool, host ) )
			: [] ),
		...( onAskUser
			? [
					bindTool(
						createConfirmActionTool( {
							onAskUser,
							autoMode,
							confirmedTools: studioTools
								.filter( ( tool ) => tool.confirmation )
								.map( ( tool ) => tool.name ),
							unlaunchedPreview,
							unattended,
							declinedActions,
						} ),
						host
					),
			  ]
			: [] ),
		...( onAskUser && canAskUser && host.ui
			? [
					bindTool(
						createPresentDesignOptionsTool( { onAskUser, tracks } ),
						host,
						undefined,
						options.liveSite
					),
			  ]
			: [] ),
		...( skillTool ? [ bindTool( skillTool, host ) ] : [] ),
		...skillTools.map( ( tool ) => bindTool( tool, host ) ),
	] as AnyStudioAgentTool[];
}

export function withChatArtifactEmission< TTool extends AnyStudioAgentTool >(
	tool: TTool,
	ui: StudioAgentUi | undefined
): TTool {
	if ( ! ui ) {
		return tool;
	}
	return {
		...tool,
		execute: async ( toolCallId, params, signal, onUpdate ) => {
			const result = await tool.execute( toolCallId, params, signal, onUpdate );
			const details = result.details as StudioToolResultDetails | undefined;
			try {
				await emitChatArtifactWidgets( ui, details?.studioArtifacts );
			} catch ( error ) {
				// Artifacts are presentation-only; a failed emit (e.g. session file
				// unwritable) must never turn a successful tool result into an error.
				console.warn( `[chat-artifacts] failed to emit artifact for ${ tool.name }:`, error );
			}
			return result;
		},
	};
}
