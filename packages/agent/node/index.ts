// The Studio Code agent: `createAgent( { host } )` and what its hosts need
// around it. The session store, settings and run-manager that only show the
// agent stay importable on their own, so those apps never load the runtime.
import '@studio/agent/node/platform';

export { importChatMedia } from '@studio/agent/core/chat-media';
export {
	galleryEditInstructions,
	saveGalleryEdit,
	undoGalleryEdit,
} from '@studio/agent/core/gallery-references';
export { createAgent, type StudioAgent } from './agent';
export { createCompleter, type Completer } from '@studio/agent/core/completion';
export type {
	HostDesignModel,
	HostRemoteSite,
	HostSite,
	StudioAgentHost,
} from '@studio/agent/core/host';
export type { AskUserHandler, AskUserQuestion, SiteInfo } from '@studio/agent/core/types';
export type { ImageGenerator } from '@studio/agent/core/image-generation';
export type { DesignTracksContext } from '@studio/agent/core/design-tracks';

// Tools a host serves next to Studio's own, such as `studio mcp`'s.
export {
	bindTool,
	defineTool,
	READ_ONLY,
	REMOTE_CHANGE,
	REMOTE_READ,
	type AnyStudioAgentTool,
} from '@studio/agent/core/tools/define-tool';
export { textResult } from '@studio/agent/core/tools/utils';
export { loadSkills } from '@studio/agent/core/skills';
export { renderHostSkill, selectUserSkills } from '@studio/agent/core/tools/skill';
export type { HostSkills } from './tools/studio-instructions';

// Turns as the host records them.
export { resolveResumeSessionContext } from './sessions/context';
export { createTurnStatsTracker } from './turn-stats';
export { addAssistantMessageUsage, createTokenUsage } from '@studio/agent/core/token-usage';

// Shared with the CLI's own commands.
export {
	closeSharedBrowser,
	ensurePlaywrightChromiumInstalled,
	getSharedBrowser,
} from './browser-utils';
export { captureScreenshotBuffer } from '@studio/agent/core/tools/screenshot-helpers';
export { validateBlocks } from '@studio/agent/core/block-validator';
export { formatCallNotes } from '@studio/agent/node/runtime/call-notes';
export { AfterChecks, checksSiteChanges } from '@studio/agent/node/runtime/tool-checks';
