// The Studio Code agent: `createAgent( { host } )` and what its hosts need
// around it. The session store, settings and run-manager that only show the
// agent stay importable on their own, so those apps never load the runtime.
export { createAgent, type StudioAgent } from './agent';
export type { HostRemoteSite, HostSite, ProgressCallback, StudioAgentHost } from './host';
export type { StudioAgentTurnConfig, StudioAgentTurnHandle } from './runtime';
export {
	remoteSiteFromStored,
	storedFromRemoteSite,
	wpcomApproval,
	WPCOM_HOST,
	type HostSiteListing,
	type RemoteHost,
	type RemoteSite,
	type StoredSiteSelection,
} from './remote-hosts';
export type { AskUserHandler, AskUserQuestion, SiteInfo } from './types';

// Tools a host serves next to Studio's own, such as `studio mcp`'s.
export {
	bindTool,
	defineTool,
	READ_ONLY,
	REMOTE_CHANGE,
	REMOTE_READ,
	type AnyStudioAgentTool,
	type StudioAgentTool,
	type StudioToolDefinition,
	type ToolResult,
} from './tools/define-tool';
export type { StudioToolsOptions } from './tools';
export { renderHostSkill, renderSkill, selectUserSkills } from './tools/skill';
export { createStudioInstructionsTool, type HostSkills } from './tools/studio-instructions';
export { siteOfCall, textResult, withTimeout } from './tools/utils';
export { loadSkills } from './skills';
export { buildSystemPrompt } from './system-prompt';
export type { ImageGenerator } from './image-generation';

// What Studio says about a site after a served tool's call, for `studio mcp`.
export { createSiteNotes, notesAfterCall, type SiteNotes } from './site-notes';
export { NO_CHANGES, SiteChanges, type SettledChanges } from './site-changes';
export { studioMessage, validationLines } from './studio-message';
export { getSessionState } from './runtime/session-state';

// Turns as the host records them.
export { resolveResumeSessionContext } from './sessions/context';
export { createTurnStatsTracker } from './turn-stats';
export {
	addAssistantMessageUsage,
	addToolCallUsage,
	createTokenUsage,
	type TokenUsage,
} from './token-usage';

// Shared with the CLI's own commands.
export {
	closeSharedBrowser,
	ensurePlaywrightChromiumInstalled,
	getSharedBrowser,
	openSharedPage,
} from './browser-utils';
export { captureScreenshotBuffer } from './tools/screenshot-helpers';
export { validateBlocks } from './block-validator';
export { blockEditorOf, type BlockValidationGate } from './block-validation-gate';
export { markedEmails, markedRows, sendForm, storedPlaces, visitorForms } from './form-submission';
