import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { runCliCommand, type ExecuteCliCommand } from '@studio/common/lib/cli-process';
import { pathExists } from '@studio/common/lib/fs-utils';
import { isFileLocked, lockFileAsync, unlockFileAsync } from '@studio/common/lib/lockfile';
import { isMultiplayerEnabled } from '@studio/common/lib/multiplayer';
import { getOrganizationDirectory } from '@studio/common/lib/well-known-paths';
import { BOT_TOOL_ACCESS } from '@studio/common/sites/bot-tools';
import { STUDIO_BOT } from '@studio/common/sites/bots';
import { __ } from '@wordpress/i18n';
import { knowledgeRequestSchema, knowledgeResultSchema, type KnowledgeRequest } from './knowledge';
import { z } from 'zod';
import { SKILL_NAME_PATTERN, SKILL_NAME_MAX_LENGTH } from '@studio/common/lib/skill-draft';
import { botSkillSchema } from './bot-skills';

// An organization lives in one WordPress, its home. For someone alone in WordPress Studio, that's
// a hidden WordPress on their computer. It says which bots there are and where their files are;
// Studio keeps that answer, so a chat without bots never waits for WordPress.

// What a bot is or knows. `content` is for what WordPress keeps outside the file at that path.
export const botFileSchema = z.object( {
	filename: z.string(),
	layer: z.string(),
	path: z.string(),
	content: z.string().optional(),
} );

const chatPolicySchema = z.record( z.string(), z.unknown() );

const organizationBotsSchema = z.array(
	z
		.object( {
			id: z.string(),
			name: z.string(),
			icon: z.string().optional(),
			// What it's there to do, in the words of whoever added it.
			job: z.string().optional(),
			// Which messages it answers: its response policy in the home.
			answers: z.enum( [ 'always', 'mention', 'never', 'rule' ] ).optional(),
			// With `rule`, the messages it answers in plain words.
			rule: z.string().optional(),
			responsePolicy: chatPolicySchema.optional(),
			// The model the bot runs on, and the provider it was picked from.
			provider: z.string().optional(),
			model: z.string().optional(),
			// The home's default model, for a bot without its own.
			fallback: z.object( { provider: z.string(), model: z.string() } ).optional(),
			// The ids of the only sites whose chats it's in. Without them, it's in every chat.
			sites: z.array( z.string() ).optional(),
			// Which tools it may use, as the Agents API writes it (bot-tools.ts). All of them without it.
			toolPolicy: z.unknown().optional(),
			files: z.array( botFileSchema ),
			// On Studio's own agent, the path of the instructions every bot follows.
			rules: z.string().optional(),
			// The skills picked for it. Studio's own agent has all of the user's without them.
			sharedSkills: z.array( z.string() ).optional(),
			ownSkills: z.array( botSkillSchema ).optional(),
		} )
		.transform( ( bot ) => ( bot.id === STUDIO_BOT.id ? { ...bot, ...STUDIO_BOT } : bot ) )
);

export type OrganizationBot = z.infer< typeof organizationBotsSchema >[ number ];

/** Where the bots' home keeps what they know about the user, once it's set up. */
export async function getAboutYouPath(): Promise< string | undefined > {
	const studio = isMultiplayerEnabled()
		? ( await readOrganizationBots() ).find( ( { id } ) => id === STUDIO_BOT.id )
		: undefined;
	return studio?.files.find( ( { filename } ) => filename === 'USER.md' )?.path;
}

const getBotsPath = () => path.join( getOrganizationDirectory(), 'bots.json' );

/** The organization's bots as its home last listed them, Studio's own agent included. */
export async function readOrganizationBots(): Promise< OrganizationBot[] > {
	try {
		return organizationBotsSchema.parse( JSON.parse( await fs.readFile( getBotsPath(), 'utf8' ) ) );
	} catch {
		return [];
	}
}

const automationsSchema = z.array(
	z.object( {
		id: z.string(),
		name: z.string(),
		// The bot that does it, and the chat it writes in.
		bot: z.string(),
		chat: z.string(),
		// Its message to the bot on each run.
		message: z.string(),
		// What it reads first, and that in words. It sends the bot what's new there, and nothing when
		// nothing is.
		source: z
			.object( {
				type: z.string(),
				settings: z.record( z.string(), z.union( [ z.string(), z.number(), z.boolean() ] ) ),
			} )
			.nullish(),
		reads: z.string().nullish(),
		// When it runs: a cron expression on the person's clock, or the time of a single run like
		// `2027-01-04 09:00`, and the same in words.
		schedule: z.string(),
		when: z.string(),
		paused: z.boolean(),
		// In seconds, like the home's.
		next: z.number().nullable(),
		last: z.number().nullable(),
	} )
);

/** Whether a schedule is the time of a single run. */
export const isSingleRun = ( schedule: string ): boolean => /^\d{4}-\d\d-\d\d /.test( schedule );

/** A job a bot does by itself on a schedule. */
export type Automation = z.infer< typeof automationsSchema >[ number ];

const getAutomationsPath = () => path.join( getOrganizationDirectory(), 'automations.json' );

/** The bots' automations as the home last listed them. */
export async function readAutomations(): Promise< Automation[] > {
	try {
		return automationsSchema.parse(
			JSON.parse( await fs.readFile( getAutomationsPath(), 'utf8' ) )
		);
	} catch {
		return [];
	}
}

/** Changes an automation from outside its chat. A bot adds them and changes what they do. */
export const automationChangeSchema = z.object( {
	id: z.string().min( 1 ),
	action: z.enum( [ 'pause', 'resume', 'delete' ] ),
} );
export type AutomationChange = z.infer< typeof automationChangeSchema >;

export async function saveAutomations( listed: unknown ): Promise< Automation[] > {
	const automations = automationsSchema.parse( listed );
	await replaceFile( getAutomationsPath(), JSON.stringify( automations, null, '\t' ) );
	return automations;
}

const getChatLock = ( chat: string ) =>
	path.join( getOrganizationDirectory(), `chat-${ chat }.lock` );

/** Whether any app is answering in the chat. */
export const isChatHeld = ( chat: string ) => isFileLocked( getChatLock( chat ) );

/** Tells the other apps that this process is answering in the chat, until the returned function runs. */
export async function holdChat( chat: string ): Promise< () => Promise< void > > {
	const lock = getChatLock( chat );
	if ( ! isMultiplayerEnabled() ) return async () => {};
	try {
		await lockFileAsync( lock, { wait: 0 } );
	} catch {
		// There's no organization, or another process holds it.
		return async () => {};
	}
	return () => unlockFileAsync( lock );
}

/** Whether the home is set up and has listed its bots, even if it has none yet. */
export const isOrganizationListed = () =>
	fs.access( getBotsPath() ).then(
		() => true,
		() => false
	);

/** Writes a file that's read at any time, so no one gets half of it. */
export async function replaceFile( file: string, content: string ): Promise< void > {
	const next = `${ file }.${ crypto.randomUUID() }`;
	try {
		await fs.writeFile( next, content );
		await fs.rename( next, file );
	} catch ( error ) {
		await fs.rm( next, { force: true } );
		throw error;
	}
}

export async function saveOrganizationBots( listed: unknown ): Promise< OrganizationBot[] > {
	const bots = organizationBotsSchema.parse( listed );
	await replaceFile( getBotsPath(), JSON.stringify( bots, null, '\t' ) );
	return bots;
}

// What the apps show of a bot.
export type ListedBot = Pick<
	OrganizationBot,
	| 'id'
	| 'name'
	| 'icon'
	| 'job'
	| 'answers'
	| 'rule'
	| 'responsePolicy'
	| 'provider'
	| 'model'
	| 'fallback'
	| 'sites'
	| 'toolPolicy'
	| 'sharedSkills'
	| 'ownSkills'
>;

// The home's default model without them.
const botModelSchema = z.object( {
	provider: z.string().min( 1 ).optional(),
	model: z.string().min( 1 ).optional(),
} );
const sharedSkillsSchema = z
	.array( z.string().max( SKILL_NAME_MAX_LENGTH ).regex( SKILL_NAME_PATTERN ) )
	.optional();
/** A bot to add, or with an id, one to change. */
const botDraftSchema = botModelSchema.extend( {
	id: z.string().optional(),
	name: z.string().trim().min( 1 ),
	job: z.string().trim(),
	icon: z
		.union( [
			z.literal( '' ),
			z
				.string()
				.max( 24000 )
				.regex( /^data:image\/png;base64,[A-Za-z0-9+/]+={0,2}$/ ),
		] )
		.optional(),
	// All sites without it.
	sites: z.array( z.string().min( 1 ) ).min( 1 ).optional(),
	// What it may use stays as it is without it.
	tools: z.union( [ z.enum( BOT_TOOL_ACCESS ), z.array( z.string().min( 1 ) ) ] ).optional(),
	sharedSkills: sharedSkillsSchema,
	// Apply only edits made in the dialog; a chat may save another skill while it is open.
	ownSkillChanges: z
		.object( {
			save: z.array( botSkillSchema ),
			remove: z.array( z.string() ),
		} )
		.optional(),
} );
/** Which messages a bot answers, Studio's own agent included. Saved on its own. */
const botAnswersSchema = z.discriminatedUnion( 'answers', [
	z.object( { id: z.string(), answers: z.enum( [ 'always', 'mention', 'never' ] ) } ),
	z.object( {
		id: z.string(),
		answers: z.literal( 'rule' ),
		// The Agents API takes no longer one.
		rule: z.string().trim().min( 1 ).max( 1000 ),
	} ),
] );
/** What there is to edit of Studio's own agent. Its skills stay as they are without them. */
const studioDraftSchema = botModelSchema.extend( {
	id: z.literal( 'studio' ),
	sharedSkills: sharedSkillsSchema,
} );
export const botChangeSchema = z.union( [
	z.object( { id: z.string(), responsePolicy: chatPolicySchema.nullable() } ),
	botAnswersSchema,
	botDraftSchema,
	studioDraftSchema,
] );
export type BotChange = z.infer< typeof botChangeSchema >;

const toListedBot = ( { files: _files, rules: _rules, ...bot }: OrganizationBot ): ListedBot => bot;

async function runOrganizationCommand(
	execute: ExecuteCliCommand,
	args: string[]
): Promise< ListedBot[] > {
	if ( ! isMultiplayerEnabled() ) {
		return [];
	}
	const bots = await runCliCommand( execute, [ 'code', ...args ], organizationBotsSchema );
	return bots.map( toListedBot );
}

export const chatMembersInputSchema = z
	.object( {
		session: z.string().uuid().optional(),
		// Select General by site, or the computer's General when no site is given.
		general: z.literal( true ).optional(),
		channel: z
			.string()
			.regex( /^[1-9]\d*$/ )
			.optional(),
		site: z.string().min( 1 ).optional(),
		changes: z
			.record( z.string().regex( /^[a-z0-9_-]{1,185}$/ ), chatPolicySchema.nullable() )
			.refine( ( changes ) =>
				Object.values( changes ).every(
					( policy ) => typeof policy?.criteria !== 'string' || policy.criteria.length <= 1000
				)
			)
			.refine( ( changes ) => Object.keys( changes ).length > 0 )
			.optional(),
	} )
	.refine( ( { session, channel, general } ) => ! general || ( ! session && ! channel ) );
export type ChatMembersInput = z.infer< typeof chatMembersInputSchema >;

export const chatMemberPoliciesSchema = z.record(
	z.string(),
	z.object( {
		policy: chatPolicySchema,
		overrides: chatPolicySchema,
		policySource: z.record( z.string(), z.string() ).optional(),
	} )
);
export type ChatMemberPolicies = z.infer< typeof chatMemberPoliciesSchema >;

export async function getOrganizationChatMembers(
	execute: ExecuteCliCommand,
	input: ChatMembersInput
): Promise< ChatMemberPolicies > {
	return runCliCommand(
		execute,
		[ 'code', 'organization-members', `--input=${ JSON.stringify( input ) }` ],
		chatMemberPoliciesSchema
	);
}

/** The bots' automations, for the apps. None unless multiplayer is on. */
export const getOrganizationAutomations = async (): Promise< Automation[] > =>
	isMultiplayerEnabled() ? readAutomations() : [];

/** Pauses, resumes or deletes an automation, and resolves with those there are now. */
export async function changeOrganizationAutomation(
	execute: ExecuteCliCommand,
	{ id, action }: AutomationChange
): Promise< Automation[] > {
	return isMultiplayerEnabled()
		? runCliCommand(
				execute,
				[ 'code', 'organization-automation', action, `--id=${ id }` ],
				automationsSchema
		  )
		: [];
}

let updatingHome: Promise< unknown > | undefined;

/**
 * The bots a message can mention, for the apps, as the home last listed them. Studio's own agent is
 * always one, and the only one until something needs the home. None unless multiplayer is on.
 */
export async function getOrganizationBots( execute: ExecuteCliCommand ): Promise< ListedBot[] > {
	if ( ! isMultiplayerEnabled() ) {
		return [];
	}
	if ( ! ( await isOrganizationListed() ) ) {
		return [ STUDIO_BOT ];
	}
	// Once each time the app runs, since it may be a newer one. If it fails, the next message or
	// change tries again.
	updatingHome ??= runOrganizationCommand( execute, [ 'organization' ] ).catch( ( error ) =>
		console.error( 'Failed to update the organization’s WordPress:', error )
	);
	const bots = await readOrganizationBots();
	return bots.length ? bots.map( toListedBot ) : [ STUDIO_BOT ];
}

/**
 * Stops the home's server once multiplayer is off. Its files stay, so the bots are back when it's
 * on again.
 */
export async function stopOrganizationWhenOff( execute: ExecuteCliCommand ): Promise< void > {
	if ( isMultiplayerEnabled() || ! ( await pathExists( getOrganizationDirectory() ) ) ) {
		return;
	}
	await runCliCommand( execute, [ 'code', 'organization-stop' ], z.unknown() );
}

/** Adds or changes a bot, and resolves with the bots there are now. */
export async function saveOrganizationBot( execute: ExecuteCliCommand, change: BotChange ) {
	if ( ! isMultiplayerEnabled() ) return [];
	return withOrganizationInput( change, ( input ) =>
		runOrganizationCommand( execute, [ 'organization-bot', 'save', input ] )
	);
}

export async function runOrganizationKnowledgeRequest(
	execute: ExecuteCliCommand,
	request: KnowledgeRequest
) {
	const input = knowledgeRequestSchema.parse( request );
	if (
		input.action === 'list' &&
		( ! isMultiplayerEnabled() || ! ( await isOrganizationListed() ) )
	) {
		return { pages: [] };
	}
	if ( ! isMultiplayerEnabled() ) throw new Error( __( 'Multiplayer mode is off.' ) );
	return withOrganizationInput( input, ( file ) =>
		runCliCommand(
			execute,
			[ 'code', 'organization-knowledge', input.action, file ],
			knowledgeResultSchema
		)
	);
}

async function withOrganizationInput< T >( data: unknown, run: ( arg: string ) => Promise< T > ) {
	// Markdown and pictures can exceed the operating system's argument size limit.
	const directory = await fs.mkdtemp( path.join( os.tmpdir(), 'studio-organization-' ) );
	const input = path.join( directory, 'input.json' );
	try {
		await fs.writeFile( input, JSON.stringify( data ), { mode: 0o600 } );
		return await run( `--input-file=${ input }` );
	} finally {
		await fs.rm( directory, { recursive: true, force: true } );
	}
}

/** Moves a bot to a live site, and resolves with the bots left once it has said hello there. */
export const moveOrganizationBot = ( execute: ExecuteCliCommand, id: string, site: string ) =>
	runOrganizationCommand( execute, [
		'organization-bot',
		'move',
		`--id=${ id }`,
		`--site=${ site }`,
	] );

/** Deletes a bot with its files, and resolves with the bots left. */
export const deleteOrganizationBot = ( execute: ExecuteCliCommand, id: string ) =>
	runOrganizationCommand( execute, [ 'organization-bot', 'delete', `--id=${ id }` ] );
