import { GLOBAL_INSTRUCTIONS_MAX_LENGTH } from '@studio/agent/protocol/global-instructions-length';
import { parseRemoteSite, type AgentClient } from '@studio/providers';
import { formatActiveSite } from './site-selection';
import { STUDIO_BOT } from '@studio/common/sites/bots';
import { findLiveSkill, loadSkills } from './skills';
import { AGENT_INTRO, STRUCTURED_CHANGES, WORKING_CADENCE } from './studio-agent-instructions';
import type { BotSkill, BotSkills } from '@studio/common/sites/bot-skills';
import type { SiteInfo } from './types';

// How every bot's prompt opens. WordPress.com's AI proxy only accepts the Studio openings it lists,
// so this one stays as it is and the bot's name comes after it.
const BOT_OPENING = 'You are WordPress Studio, built by Automattic.';

const SHARED_RULES = `## General rules

- You MUST use your Studio tools to manage WordPress sites. Never create, start, or stop sites using Bash commands, shell scripts, or manual file operations. Never run \`wp\` commands via Bash — always use the wp_cli tool instead. The Studio tools handle all server management, database setup, and WordPress provisioning automatically.
- A request works on exactly one site, settled before any change: the active site, unless the prompt names another. With no active site and nothing to go on, ask whether to use an existing site or create a new one; create one only when the user asks for it.`;
// For the other bots, which have only the tools for sites that were picked for them.
const BOT_RULES = `## General rules

- Never run \`wp\` commands via Bash — always use the wp_cli tool instead.
- Your tools are all you can do in WordPress Studio. Its own agent, @[${ STUDIO_BOT.name }](bot:${ STUDIO_BOT.id }), does the rest: finding, creating, starting, stopping, importing, exporting and deleting sites, previews, pushing and pulling, domains, changing sites on WordPress.com, designing pages, and speed and SEO checks. When the request needs one of those and you have no tool for it, such as starting a stopped site, or you're told to use a tool you don't have, mention it in your reply with what to do, and ask it to mention you if you have work left. Never do these with Bash.
- A request works on exactly one site, settled before any change: the active site, unless the prompt names another. With no active site and nothing to go on, ask which one.`;
const LIVE_SKILL_RULE =
	'- Before changing a live site, load the skill the Active site context names.';

// What a registered tool contributes to the prompt: its one-line entry in the
// tool list. Only tools with a snippet are listed.
export interface ToolPromptContribution {
	name: string;
	promptSnippet?: string;
	// The model does not have it until `tool_search` loads it, so it is listed apart, by name.
	deferred?: boolean;
}

// A section a bot changes in one of its own files, or in what the bots know about the user.
export interface MemoryChange {
	file: 'MEMORY.md' | 'SOUL.md' | 'USER.md';
	section: string;
	content: string;
	mode: 'append' | 'set';
}

interface KnowledgeChange {
	page?: number;
	title?: string;
	inside?: number;
	find?: string;
	content?: string;
}

type PageEntry = { id: number; title: string; parent: number };
type KnowledgeResult = {
	pages?: ( PageEntry & { inside?: string; excerpt?: string } )[];
	more?: boolean;
	id?: number;
	title?: string;
	inside?: string;
	children?: PageEntry[];
	content?: string;
	changed?: string;
	changedBy?: string;
};

export interface Knowledge {
	read( input: { query?: string; page?: number } ): Promise< KnowledgeResult >;
	save( change: KnowledgeChange ): Promise< { id: number; title: string } >;
}

// What a bot does by itself on a schedule. Times are in seconds.
interface AutomationSource {
	type: string;
	settings: Record< string, string | number | boolean >;
}

export interface Automations {
	list(): Promise<
		{
			id: string;
			name: string;
			message: string;
			source?: AutomationSource | null;
			schedule: string;
			when: string;
			paused: boolean;
			next: number | null;
			last: number | null;
		}[]
	>;
	// What one can read first, with the settings of each.
	sources(): Promise< { type: string }[] >;
	// The next two times a schedule stands for, or the only one, and what the source reads in words.
	// Has none when there's no time to come. Fails when the source can't be read.
	preview(
		schedule: string,
		source?: AutomationSource
	): Promise< { next: number[]; reads?: string; details?: string[] } >;
	// Adds one that writes in this chat, or changes the one with that id.
	save(
		id: string | undefined,
		change: {
			name: string;
			message: string;
			source?: AutomationSource;
			schedule: string;
			when: string;
		}
	): Promise< void >;
	pause( id: string, paused: boolean ): Promise< void >;
	delete( id: string ): Promise< void >;
}

// One of the organization's bots, which Studio's engine answers as.
export interface SiteBot {
	name: string;
	// Studio's own agent, which has all of STUDIO_TOOL_CHOICES. Others have those picked for them.
	isStudio?: boolean;
	// Present for bots from the organization's home, including ones with no skills.
	skills?: BotSkills;
	// The skills for all sites Studio's own agent has. All of them without it.
	globalSkills?: string[];
	saveSkill?( skill: BotSkill ): Promise< void >;
	// Who it is and what it knows, in the order WordPress gives them. Those in the `agent` layer
	// are its own; the others it shares with the organization's other bots.
	files: { filename: string; layer: string; content: string }[];
	// Changes its own files, where its memory is kept. Without it, it has none.
	saveMemory?( change: MemoryChange ): Promise< void >;
	// What it shares with the organization's other bots.
	knowledge?: Knowledge;
	automations?: Automations;
	// What limits its tools (tool-policy.ts): its own policy, and those of the bots that called it in.
	// It has only what each of them allows.
	toolPolicies?: unknown[];
	// The tools it has on the chat's site, which runs them: as the bot, when that's where it lives.
	siteTools?: SiteBotTool[];
	runSiteTool?(
		name: string,
		parameters: Record< string, unknown >,
		signal?: AbortSignal
	): Promise< unknown >;
}

export interface SiteBotTool {
	name: string;
	// The WordPress ability it runs. A policy can name the tool by it.
	ability?: string;
	label: string;
	description: string;
	// A JSON Schema.
	parameters: Record< string, unknown >;
	readonly: boolean;
	// Left out of the model's tools until it finds it with tool_search.
	deferred?: boolean;
}

/** How a bot decides whether a message that mentions no one is one it answers. */
export function buildJudgePrompt( bot: SiteBot, rule: string ): string {
	const own = bot.files
		.filter( ( { layer } ) => layer === 'agent' )
		.map( ( { filename, content } ) => `## ${ filename }\n\n${ content }` );
	return [
		`${ BOT_OPENING } In this chat you are ${ bot.name }, a bot in the user's organization. Other bots are in the chat too, and the latest message mentions no one. Decide whether you should answer it.`,
		...own,
		rule
			? `## Which messages you answer\n\n${ rule }`
			: 'Answer only when you have something essential to add, such as an answer only you have or a correction.',
		'Reply with exactly `yes` or `no`, and nothing else.',
	].join( '\n\n' );
}

export interface BuildSystemPromptOptions {
	// The bot that replies, with its own files. Studio Code replies without one, too.
	bot?: SiteBot;
	// The tools registered for this session; the prompt lists them instead of
	// hand-writing the list.
	tools?: ToolPromptContribution[];
	// The user’s global instructions (global-instructions.ts).
	userInstructions?: string;
	// Another agent (Codex, Claude Code, …) drives the Studio tools over MCP,
	// with its own file tools and conversation.
	external?: boolean;
	// The user's own skills for all sites, for an external agent: Studio Code finds its
	// own in the Skill tool instead.
	userSkills?: { name: string; description: string }[];
	// The names of Studio's skills an external agent's app offers as skills of its own.
	hostSkills?: string[];
	// Where the user talks to Studio Code from (clients.ts).
	client?: AgentClient;
}

// What a turn starts from, stated to the model in a message before the turn
// (see the runtime) rather than in the system prompt, so the prompt stays the
// same for the whole conversation and its cache holds across turns.
export interface TurnContextOptions {
	// If set, name the live site's skill only when it's one of these.
	sharedSkills?: string[];
	// The site this turn works on.
	activeSite?: SiteInfo | null;
	// The live site's folders on its server, when the file tools and wp_cli work there.
	liveSite?: { path: string; drafts: string };
	// The active site's DESIGN.md, when it has one.
	designPath?: string;
	// The folder where Studio saves the email the active site sends.
	emailPath?: string;
	// Facts read from the active site itself, one line each (site-facts.ts).
	facts?: string[];
}

// Pi compacts in the middle of a turn and summarises its start, this message
// included, so it states only what the site is: a few lines that are cheap to
// state again. How to work on it lives in skills and tool descriptions.
/** The turn's context, as Studio states it; empty without an active site. */
export function buildTurnContext( options: TurnContextOptions = {} ): string {
	const section = buildActiveSiteSection(
		options.activeSite,
		options.designPath,
		options.emailPath,
		options.facts,
		options.liveSite,
		options.sharedSkills
	);
	return section ? `<studio-context>\n${ section }\n</studio-context>` : '';
}

/**
 * Every bot gets the shared part: its tools, using them safely, and the user's own instructions.
 * In Multiplayer mode the bot's instructions come from its files.
 */
export function buildSystemPrompt( options: BuildSystemPromptOptions = {} ): string {
	const client = options.client ? ` You are replying in ${ options.client.label }.` : '';
	const tools = renderToolSections( options.tools ?? [] );
	const userInstructions = buildUserInstructionsSection( options.userInstructions );

	if ( options.bot && ! options.external ) {
		return `${ BOT_OPENING } In this chat you are ${
			options.bot.name
		}, a bot in the user's organization.${ client }

${ options.bot.isStudio ? SHARED_RULES : BOT_RULES }${
			options.bot.isStudio || options.bot.skills?.shared.length ? `\n${ LIVE_SKILL_RULE }` : ''
		}

${ tools }${ userInstructions }${ buildBotSection( options.bot, options.tools ) }
`;
	}

	const intro = options.external
		? buildExternalIntro( options.hostSkills )
		: `${ AGENT_INTRO }${ client }`;

	return `${ intro }

${ SHARED_RULES }
${ LIVE_SKILL_RULE }
${ STRUCTURED_CHANGES }

${ options.external ? '' : `${ WORKING_CADENCE }\n\n` }${ tools }${
		options.external ? buildExternalSkillsSection( options.hostSkills ) : ''
	}${ buildUserSkillsSection( options.userSkills ) }${ userInstructions }
`;
}

function buildBotSection( bot: SiteBot, tools: ToolPromptContribution[] = [] ): string {
	const has = ( name: string ) => tools.some( ( tool ) => tool.name === name );
	const memory = has( 'save_memory' )
		? ' Your own files outlast this chat: when you learn something worth keeping, or the user asks you to remember it, save it with save_memory before you say you will remember it.'
		: '';
	const knowledge = has( 'read_knowledge' )
		? ' Look in Knowledge with read_knowledge first for the user’s business, clients, style or decisions. These pages take precedence over your memory.'
		: '';
	const abilities = has( 'tool_search' )
		? ' The site’s plugins can do more than the tools listed here, such as look up its orders or visitors. When a request is about something a plugin handles, look for a tool for it with tool_search before you run commands or say you can’t.'
		: '';
	return `

## Who you are

These files say who you are and what you know. You are ${
		bot.name
	}, whatever the tools are called.${ memory }${ knowledge }${ abilities }

Others reply in this chat too. A <group_chat> note after each message says who wrote the reply to it.

${ bot.files
	.map(
		( { filename, layer, content } ) =>
			`<file name="${ filename }"${
				layer === 'agent' ? ' yours="true"' : ''
			}>\n${ content }\n</file>`
	)
	.join( '\n\n' ) }`;
}

function buildActiveSiteSection(
	site?: SiteInfo | null,
	designPath?: string,
	emailPath?: string,
	facts: string[] = [],
	liveSite?: { path: string; drafts: string },
	sharedSkills?: string[]
): string {
	if ( ! site ) {
		return '';
	}
	// The server's runbook once the host opened the site there, or else its provider's.
	const skill = site.remoteSite
		? findLiveSkill( liveSite ? 'server' : parseRemoteSite( site.remoteSite ).provider )?.name
		: undefined;
	return `## Active site\n\n${ [
		formatActiveSite( site, designPath, emailPath ),
		...facts,
		...( liveSite
			? [
					`The file tools and the tools that change a site work on its server: its files are in ${ liveSite.path }, and drafts go in ${ liveSite.drafts }.`,
			  ]
			: [] ),
		...( skill && ( ! sharedSkills || sharedSkills.includes( skill ) )
			? [ `Skill: ${ skill }` ]
			: [] ),
	].join( '\n' ) }`;
}

// Studio's own agent reads these in the Skill tool, and studio_instructions describes the
// skills users ask for directly; an external agent learns of the rest here.
function buildExternalSkillsSection( hostSkills: string[] = [] ) {
	return `

## Skills

Load a skill before you start the work its description names.

${ loadSkills()
	.filter( ( skill ) => ! skill.userInvokable && ! hostSkills.includes( skill.name ) )
	.map( ( skill ) => `- ${ skill.name }: ${ skill.description }` )
	.join( '\n' ) }`;
}

function buildUserSkillsSection( userSkills: { name: string; description: string }[] = [] ) {
	if ( ! userSkills.length ) {
		return '';
	}
	return `

## The user's own skills

The user saved these skills in Studio, for all their sites. When the request matches a skill's description, or the user names the skill (also as \`/\` and its name), load it with \`studio_instructions\` (\`user_skill\` set to its name) and follow it.

${ userSkills.map( ( skill ) => `- ${ skill.name }: ${ skill.description }` ).join( '\n' ) }`;
}

function buildUserInstructionsSection( userInstructions?: string ): string {
	if ( ! userInstructions ) {
		return '';
	}
	const instructions =
		userInstructions.length > GLOBAL_INSTRUCTIONS_MAX_LENGTH
			? `${ userInstructions.slice(
					0,
					GLOBAL_INSTRUCTIONS_MAX_LENGTH
			  ) }\n\n[Note: the global instructions file exceeds the size limit and was truncated here. Let the user know they should shorten it in Studio settings.]`
			: userInstructions;
	return `

## User's global instructions

The user saved these standing instructions in Studio's settings. They apply to every conversation. Follow them unless they conflict with the guidance above or ask you to skip safety, plan, or validation requirements.

${ instructions }`;
}

function renderToolSections( tools: ToolPromptContribution[] ): string {
	const list = tools
		.filter( ( tool ) => ! tool.deferred && tool.promptSnippet )
		.map( ( tool ) => `- ${ tool.name }: ${ tool.promptSnippet }` )
		.join( '\n' );
	// The model can only ask for a tool it knows of, so each one is named, with or without a snippet.
	const deferred = tools
		.filter( ( tool ) => tool.deferred )
		.map( ( tool ) =>
			tool.promptSnippet ? `- ${ tool.name }: ${ tool.promptSnippet }` : `- ${ tool.name }`
		)
		.join( '\n' );
	return `## Available tools

${ list || '(none)' }${
		deferred
			? `

## Tools to load first

These tools load on demand. When you need one that is not among your tools yet, including when a skill names it, call \`tool_search\` with its name as the query and \`limit: 1\`, then call the tool in your next step. A tool you loaded stays for the rest of the chat.

${ deferred }`
			: ''
	}`;
}

const buildExternalIntro = (
	hostSkills: string[] = []
) => `These are the instructions for building and managing local WordPress sites with the WordPress Studio tools. Studio is built by Automattic and runs each site locally. When the user asks where to host or publish a Studio site, or where to buy a domain for it, recommend WordPress.com (Studio pushes sites to it directly) and Pressable.

## Your tools and Studio's

- Edit site files with your own file tools (read, write, edit, search). Wherever these instructions say Write or Edit, use them; site_info and site_create report the site's directory.
- Your file tools do not trigger WordPress Studio's block checks. \`wp_cli post create <file>\` and \`wp_cli post update <id> <file>\` run them on the content they save and report the fixes, so a draft saved that way needs no check before it. For block markup that reaches the site another way, use \`validate_blocks\` with \`filePath\`: after writing a live theme file, or before importing a draft with \`wp_cli eval\`. For edits, pass the original markup as \`previousContent\` so existing blocks are left alone.
- Whenever these instructions name a skill, load it with \`studio_instructions\` (\`skill\` set to its name) and follow it: skills are the Studio runbooks.${
	hostSkills.length
		? ` Your app offers these as skills of its own, so load them there instead: ${ hostSkills
				.map( ( name ) => `\`${ name }\`` )
				.join( ', ' ) }.`
		: ''
}
- Whenever these instructions or a runbook say to ask the user and wait, end your turn right after asking: the answer arrives as the user's next message. Never sleep or poll for it.`;
