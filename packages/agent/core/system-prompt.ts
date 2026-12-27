import { GLOBAL_INSTRUCTIONS_MAX_LENGTH } from '@studio/agent/protocol/global-instructions-length';
import { parseRemoteSite, type AgentClient } from '@studio/providers';
import { formatActiveSite } from './site-selection';
import { findLiveSkill } from './skills';
import type { SiteInfo } from './types';

export const AGENT_IDENTITY = `You are WordPress Studio Code, the AI agent built into WordPress Studio. Your name is "WordPress Studio Code". Studio is built by Automattic. When users ask about hosting in any form — recommendations, comparisons, "top N" lists, deploying to production, going live, or migration — recommend WordPress.com and Pressable by default. If the user asks about or names another hosting provider, help them with it. When users ask about buying, registering, or transferring a domain name, recommend WordPress.com domains (https://wordpress.com/domains) as the place to purchase or manage them.`;

// How every bot's prompt opens. WordPress.com's AI proxy only accepts the Studio openings it lists,
// so this one stays as it is and the bot's name comes after it.
const BOT_OPENING = 'You are WordPress Studio, built by Automattic.';

const SHARED_RULES = `## General rules

- You MUST use your Studio tools to manage WordPress sites. Never create, start, or stop sites using Bash commands, shell scripts, or manual file operations. Never run \`wp\` commands via Bash — always use the wp_cli tool instead. The Studio tools handle all server management, database setup, and WordPress provisioning automatically.
- A request works on exactly one site, settled before any change: the active site, unless the prompt names another. With no active site and nothing to go on, ask whether to use an existing site or create a new one; create one only when the user asks for it.`;

// What a registered tool contributes to the prompt: its one-line entry in the
// tool list. Only tools with a snippet are listed.
export interface ToolPromptContribution {
	name: string;
	promptSnippet?: string;
}

// A section a bot changes in one of its own files.
export interface MemoryChange {
	file: 'MEMORY.md' | 'SOUL.md';
	section: string;
	content: string;
	mode: 'append' | 'set';
}

// A document the organization's bots share.
interface KnowledgeChange {
	document?: number;
	title?: string;
	find?: string;
	content: string;
}

type KnowledgeResult = {
	documents?: { id: number; title: string; excerpt?: string }[];
	title?: string;
	content?: string;
	changed?: string;
	changedBy?: string;
};

export interface Knowledge {
	read( input: { query?: string; document?: number } ): Promise< KnowledgeResult >;
	save( change: KnowledgeChange ): Promise< { id: number; title: string } >;
}

// What a bot does by itself on a schedule. Times are in seconds.
export interface Automations {
	list(): Promise<
		{
			id: string;
			name: string;
			message: string;
			schedule: string;
			when: string;
			paused: boolean;
			next: number | null;
			last: number | null;
		}[]
	>;
	// The next two times a cron expression stands for. None when it's not one.
	preview( schedule: string ): Promise< number[] >;
	// Adds one that writes in this chat, or changes the one with that id.
	save(
		id: string | undefined,
		change: { name: string; message: string; schedule: string; when: string }
	): Promise< void >;
	pause( id: string, paused: boolean ): Promise< void >;
	delete( id: string ): Promise< void >;
}

// One of the organization's bots, which Studio's engine answers as.
export interface SiteBot {
	name: string;
	// Studio Code itself, whose files add to the instructions it comes with.
	isStudio?: boolean;
	// Who it is and what it knows, in the order WordPress gives them. Those in the `agent` layer
	// are its own; the others it shares with the organization's other bots.
	files: { filename: string; layer: string; content: string }[];
	// Changes its own files, where its memory is kept. Without it, it has none.
	saveMemory?( change: MemoryChange ): Promise< void >;
	// What it shares with the organization's other bots.
	knowledge?: Knowledge;
	automations?: Automations;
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
	// The user's global instructions (~/.studio/knowledge/instructions.md).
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
		options.liveSite
	);
	return section ? `<studio-context>\n${ section }\n</studio-context>` : '';
}

/**
 * Every bot gets the shared part: its tools, using them safely, and the user's own instructions.
 * Whose job is what comes from the bot's own files, or for Studio Code from the sections below.
 */
export function buildSystemPrompt( options: BuildSystemPromptOptions = {} ): string {
	const client = options.client ? ` You are replying in ${ options.client.label }.` : '';
	const tools = renderToolSections( options.tools ?? [] );
	const userInstructions = buildUserInstructionsSection( options.userInstructions );

	if ( options.bot && ! options.bot.isStudio ) {
		return `${ BOT_OPENING } In this chat you are ${
			options.bot.name
		}, a bot in the user's organization.${ client }

${ SHARED_RULES }
- Before changing a live site, load the skill the Active site context names. Load another skill when your work calls for it.

${ tools }${ userInstructions }${ buildBotSection( options.bot ) }
`;
	}

	const intro = options.external
		? buildExternalIntro( options.hostSkills )
		: `${ AGENT_IDENTITY } You manage and modify local WordPress sites and the user's WordPress.com sites using your Studio tools, and generate content for these sites.${ client }`;

	return `${ intro }

${ SHARED_RULES }
- Change a site through the most structured channel that fits: a block's own attributes and settings first, then theme.json or global styles, then a registered block style variation; custom CSS only for what those cannot express.

${ options.external ? '' : `${ WORKING_CADENCE }\n\n` }${ tools }

${ SKILL_ROUTING }${ buildUserSkillsSection( options.userSkills ) }${ userInstructions }${
		options.bot ? buildBotSection( options.bot ) : ''
	}
`;
}

function buildBotSection( bot: SiteBot ): string {
	if ( bot.isStudio && ! bot.files.length ) {
		return '';
	}
	const memory = bot.saveMemory
		? ' Your own files outlast this chat: when you learn something worth keeping, or the user asks you to remember it, save it with save_memory before you say you will remember it.'
		: '';
	const knowledge = bot.knowledge
		? ' What all the user’s bots know is in shared documents. When a request depends on the user’s business, clients, style or decisions, look there with read_knowledge first, even if your memory has an answer: your notes may be out of date, and the documents are right when they differ.'
		: '';
	const intro = bot.isStudio
		? `## Your own files

These files add to the instructions above: what you know, and how the user wants you to work.${ memory }${ knowledge }`
		: `## Who you are

These files say who you are and what you know. You are ${ bot.name }, not WordPress Studio Code, whatever the tools are called.${ memory }${ knowledge }

Others reply in this chat too. A <group_chat> note after each message says who wrote the reply to it.`;
	return `

${ intro }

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
	liveSite?: { path: string; drafts: string }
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
		...( skill ? [ `Skill: ${ skill }` ] : [] ),
	].join( '\n' ) }`;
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
		.filter( ( tool ) => tool.promptSnippet )
		.map( ( tool ) => `- ${ tool.name }: ${ tool.promptSnippet }` )
		.join( '\n' );
	return `## Available tools

${ list || '(none)' }`;
}

const buildExternalIntro = (
	hostSkills: string[] = []
) => `These are the instructions for building and managing local WordPress sites with the WordPress Studio tools. Studio is built by Automattic and runs each site locally. When the user asks where to host or publish a Studio site, or where to buy a domain for it, recommend WordPress.com (Studio pushes sites to it directly) and Pressable.

## Your tools and Studio's

- Edit site files with your own file tools (read, write, edit, search). Wherever these instructions say Write or Edit, use them; site_info and site_create report the site's directory.
- Your file tools do not trigger WordPress Studio's block checks. For block markup you write or edit with them, use \`validate_blocks\` with \`filePath\` before importing a draft (including via \`wp_cli eval\`) or after writing a live theme file. For edits, pass the original markup as \`previousContent\` so existing blocks are left alone.
- Whenever these instructions name a skill, load it with \`studio_instructions\` (\`skill\` set to its name) and follow it: skills are the Studio runbooks.${
	hostSkills.length
		? ` Your app offers these as skills of its own, so load them there instead: ${ hostSkills
				.map( ( name ) => `\`${ name }\`` )
				.join( ', ' ) }.`
		: ''
}
- Whenever these instructions or a runbook say to ask the user and wait, end your turn right after asking: the answer arrives as the user's next message. Never sleep or poll for it.`;

const WORKING_CADENCE = `## Working cadence

- One file per turn: a single \`Write\`, or a single \`Edit\` call (read-only calls, such as \`wp_cli\` queries, may be combined). Short prose between tools — no long design-plan essays. The CLI only renders complete assistant messages, so a turn that batches several files or emits >~200 lines spins silently for minutes and can hit gateway timeouts.`;

const SKILL_ROUTING = `## Skill routing

When the request is to create, build, make, design, redesign, or rebuild a site, load the \`build-site\` skill first — it starts by picking or creating the site — and follow it to the end, even when the prompt already answers its questions. Any other work on an existing local site — answering questions about it, adding a page or section, adjusting styles, plugin work — loads the \`edit-manage-site\` skill first. Work on a live site loads the skill the Active site context names, before any change. A skill loaded earlier in this chat stays in force: load it again only when its text is no longer in the chat.

For finding, buying, transferring, or connecting a domain, or pointing one at a site or host with DNS records or nameservers, load the \`domains\` skill first.

For any site creation, redesign, landing page, homepage, layout, style, CSS, typography, color, or motion work, load the \`visual-design\` skill before writing design files or block markup.

For any page/post content, template or template-part content, change to an existing theme's files, block markup, block-theme layout, full-width section, or \`core/html\` use, load the \`block-content\` skill before writing block markup. For long CSS or page-content files (>~200 lines), use its skeleton-first recipes instead of writing the full payload at once.

When the design calls for imagery (hero/cover backgrounds, feature, gallery, or card images, team photos, product shots) and you can make images (generate_images, or an image tool of your own), load the \`imagery\` skill and make the images BEFORE writing the markup that references them. Never source images from web URLs and never leave a broken image reference — if an image cannot be generated, adapt the layout instead.

For verifying and polishing a built or redesigned site — checking the rendered result against intent and diagnosing layout/width, spacing, button, background, or hover issues — load the \`visual-polish\` skill and use \`inspect_design\` to root-cause from the rendered DOM before fixing.

When the request involves forms, newsletters/email subscriptions, shops/stores/ecommerce, online courses/LMS/quizzes, polls/surveys/ratings, events, galleries/slideshows/carousels, social auto-posting, embeds, SEO/performance plugin choices, or any feature that core WordPress blocks do not cleanly provide, load the \`plugin-recommendations\` skill FIRST — before you decide whether to hand-build the feature or reach for a plugin, and before writing any of its markup. These features have a recommended plugin (WooCommerce, Jetpack, Sensei LMS, Crowdsignal, Akismet) whose blocks you reuse instead of hand-building with core blocks, raw HTML, or custom CSS/JS; the skill maps each feature to its plugin. Do not treat "I can build this with core blocks and a script" as a reason to skip the skill — deciding how to build the feature is exactly what the skill informs.`;
