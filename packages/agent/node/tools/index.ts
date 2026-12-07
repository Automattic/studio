import { emitChatArtifactWidgets } from '@studio/agent/node/chat-artifacts';
import { createAskUserQuestionTool } from './ask-user-question';
import { convertToBlocksTool } from './convert-to-blocks';
import { createPreviewTool } from './create-preview';
import { createSiteTool } from './create-site';
import { bindTool } from './define-tool';
import { deletePreviewTool } from './delete-preview';
import { deleteSiteTool } from './delete-site';
import { exportSiteTool } from './export-site';
import { generateImagesTool } from './generate-images';
import { importSiteTool } from './import-site';
import { installTaxonomyScriptsTool } from './install-taxonomy-scripts';
import { listConnectedRemoteSitesTool } from './list-connected-remote-sites';
import { listPreviewsTool } from './list-previews';
import { listSitesTool } from './list-sites';
import { auditPerformanceTool } from './need-for-speed';
import { openAnnotationBrowserTool } from './open-annotation-browser';
import { pullSiteTool } from './pull-site';
import { pushSiteTool } from './push-site';
import { queryPageTool } from './query-page';
import { auditSeoTool } from './rank-me-up';
import { saveSkillTool } from './save-skill';
import { scaffoldThemeTool } from './scaffold-theme';
import { sendFeedbackTool } from './send-feedback';
import { getSiteInfoTool } from './site-info';
import { createSkillTool } from './skill';
import { startSiteTool } from './start-site';
import { stopSiteTool } from './stop-site';
import { takeScreenshotTool } from './take-screenshot';
import { updatePreviewTool } from './update-preview';
import { runWpCliTool } from './wp-cli';
import type {
	AnyStudioAgentTool,
	StudioToolDefinition,
	StudioToolResultDetails,
	StudioToolsOptions,
} from './define-tool';
import type { StudioAgentHost, StudioAgentUi } from '@studio/agent/node/host';
import type { Skill } from '@studio/agent/node/skills';
import type { AskUserHandler } from '@studio/agent/node/types';
import type { UserSkill } from '@studio/common/lib/user-skills';

export type { StudioToolsOptions } from './define-tool';

export const studioToolDefinitions: StudioToolDefinition[] = [
	createSiteTool,
	listSitesTool,
	getSiteInfoTool,
	startSiteTool,
	stopSiteTool,
	deleteSiteTool,
	createPreviewTool,
	listPreviewsTool,
	updatePreviewTool,
	deletePreviewTool,
	runWpCliTool,
	scaffoldThemeTool,
	convertToBlocksTool,
	takeScreenshotTool,
	queryPageTool,
	generateImagesTool,
	installTaxonomyScriptsTool,
	auditPerformanceTool,
	auditSeoTool,
	listConnectedRemoteSitesTool,
	pushSiteTool,
	pullSiteTool,
	importSiteTool,
	exportSiteTool,
	openAnnotationBrowserTool,
	sendFeedbackTool,
];

// The Studio tools as they appear to an agent, bound to `host`: each decides
// for itself. Visual results show in the conversation only when the host has a
// UI; otherwise they would leak into terminal transcripts.
export function resolveStudioTools(
	host: StudioAgentHost,
	options: StudioToolsOptions = {}
): AnyStudioAgentTool[] {
	return studioToolDefinitions.flatMap( ( definition ) => {
		const tool = definition.forHost ? definition.forHost( options, host ) : definition;
		return tool
			? [ withChatArtifactEmission( bindTool( tool, host, options.tracks ), host.ui ) ]
			: [];
	} );
}

// The tools of a conversation with the model: Studio's, the questions when the
// user can answer them, and the skills, with save_skill for the create-skill skill.
export function resolveConversationTools(
	host: StudioAgentHost,
	{
		onAskUser,
		userSkills,
		onSkillLoad,
		...options
	}: StudioToolsOptions & {
		onAskUser?: AskUserHandler;
		// The user's own skills, for the active site and for all sites, offered next to Studio's.
		userSkills?: UserSkill[];
		// Receives each loaded skill, so the runtime can make its tools available.
		onSkillLoad?: ( skill: Skill ) => void;
	}
): AnyStudioAgentTool[] {
	// The feedback skill only works through send_feedback.
	const skillTool = createSkillTool( {
		excluded: host.sendFeedback ? [] : [ 'feedback' ],
		userSkills,
		onLoad: onSkillLoad,
	} );
	return [
		...resolveStudioTools( host, options ),
		...( onAskUser ? [ bindTool( createAskUserQuestionTool( onAskUser ), host ) ] : [] ),
		...( skillTool ? [ bindTool( skillTool, host ), bindTool( saveSkillTool, host ) ] : [] ),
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
