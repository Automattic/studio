import { __ } from '@wordpress/i18n';
import { z } from 'zod';
import { RemoteSiteError, siteAbilityError } from './errors';
import type { RunAbility } from './site-members';
import type { SiteBotChanges, SiteBotDetails } from './types';

const inputSchema = z.object( {
	name: z.string().trim().min( 1 ),
	job: z.string().trim().min( 1 ),
} );
const accessSchema = z.object( { users: z.array( z.unknown() ) } );
const createdSchema = z.object( { agent_id: z.int().positive() } );
const writtenSchema = z.object( { success: z.literal( true ) } );
const nameSchema = z.string().trim().min( 1 );
const skillSchema = z.object( {
	name: nameSchema,
	description: z.string(),
	instructions: z.string(),
} );
// Saving and deleting a skill both answer with its name.
const savedSkillSchema = z.object( { name: nameSchema } );
const skillsSchema = z.object( {
	own: z.array( z.object( { name: nameSchema } ) ),
	shared: z.array(
		skillSchema.omit( { instructions: true } ).extend( {
			picked: z.boolean(),
			available: z.boolean(),
		} )
	),
} );
const agentSchema = z.object( {
	agent: createdSchema.extend( { agent_name: z.string() } ),
} );
const updatedSchema = z.union( [ writtenSchema, agentSchema ] );
const changesSchema = z.strictObject( {
	name: nameSchema.max( 60 ).optional(),
	job: z.string().trim().max( 4000 ).optional(),
	sharedSkills: z.array( nameSchema ).optional(),
	ownSkills: z
		.strictObject( {
			save: z.array( skillSchema ),
			remove: z.array( nameSchema ),
		} )
		.optional(),
} );
const introduction = ( name: string ) => `You are **${ name }**.`;

// SSH reports an absent ability as outdated_agents_api instead of a REST code.
const missingAbility = ( output: unknown ) => {
	const code = siteAbilityError( output );
	return (
		code === 'rest_ability_not_found' || code === 'rest_no_route' || code === 'outdated_agents_api'
	);
};

// A name without Latin letters has no slug of its own.
const botSlug = ( name: string ) =>
	name
		.normalize( 'NFD' )
		.replace( /\p{M}/gu, '' )
		.toLowerCase()
		.replace( /[^a-z0-9]+/g, '-' )
		.slice( 0, 40 )
		.replace( /^-|-$/g, '' ) || 'bot';

type BotOperation = 'create' | 'read' | 'update' | 'delete';

function failureMessage( code: string | undefined, operation: BotOperation ): string {
	switch ( code ) {
		case 'ability_invalid_permissions':
		case 'agents_access_forbidden':
		case 'permission_denied':
		case 'rest_ability_cannot_execute':
		case 'rest_forbidden':
			return __( 'Your WordPress account can’t do this on the site.' );
		case 'agent_not_found':
			return __( 'This bot is no longer on the site.' );
		case 'outdated_agents_api':
		case 'rest_ability_not_found':
		case 'rest_no_route':
			if ( operation === 'create' ) return __( 'The site needs Data Machine to add a bot.' );
			if ( operation === 'delete' )
				return __( 'Update Data Machine on the site to delete this bot.' );
			return __( 'Update Data Machine on the site to edit this bot.' );
		case 'wordpress_user':
			return __( 'Enter an existing WordPress user in the site’s connection settings.' );
		default:
			return __( 'The site didn’t complete the request.' );
	}
}

function siteBotAccess( operation: BotOperation, runAbility: RunAbility ) {
	const failure = ( output?: unknown, cause?: unknown ) =>
		new RemoteSiteError(
			failureMessage( siteAbilityError( output ), operation ),
			`site_bot_${ operation }`,
			{ cause }
		);
	const checked = < T >( schema: z.ZodType< T >, output: unknown ) => {
		const result = schema.safeParse( output );
		if ( siteAbilityError( output ) || ! result.success ) throw failure( output );
		return result.data;
	};
	const run: RunAbility = async ( ability, args ) => {
		try {
			return await runAbility( ability, args );
		} catch ( error ) {
			if ( error instanceof RemoteSiteError ) throw error;
			throw failure( undefined, error );
		}
	};
	// Bot operators can read individual grants; only site admins can read the wildcard grants.
	const requireAdmin = async () =>
		checked( accessSchema, await run( 'agents/list-agent-users', { agent: '*' } ) );
	const lookupAgent = ( agent: string ) => run( 'datamachine/get-agent', { agent } );
	const getAgent = async ( agent: string ) =>
		checked( agentSchema, await lookupAgent( agent ) ).agent;
	const writeMemory = async ( agent_id: number, section: string, content: string ) =>
		checked(
			writtenSchema,
			await run( 'datamachine/update-agent-memory', {
				agent_id,
				file: 'SOUL.md',
				mode: 'set',
				section,
				content,
			} )
		);
	const readMemory = async ( agent_id: number, section: string ) => {
		const output = await run( 'datamachine/get-agent-memory', {
			agent_id,
			file: 'SOUL.md',
			section,
		} );
		return siteAbilityError( output ) === 'agent_memory_read_failed'
			? ''
			: checked( z.object( { content: z.string() } ), output ).content.trim();
	};
	return { run, failure, checked, requireAdmin, lookupAgent, getAgent, writeMemory, readMemory };
}

export async function createSiteBot( input: Record< string, string >, runAbility: RunAbility ) {
	const { run, failure, checked, requireAdmin, writeMemory } = siteBotAccess(
		'create',
		runAbility
	);
	const { name, job } = checked( inputSchema, input );
	await requireAdmin();

	const base = botSlug( name );
	for ( let attempt = 1; attempt <= 5; attempt++ ) {
		const output = await run( 'datamachine/create-agent', {
			agent_slug: attempt === 1 ? base : `${ base }-${ attempt }`,
			agent_name: name,
		} );
		const code = siteAbilityError( output );
		if ( code === 'agent_slug_conflict' && attempt < 5 ) continue;
		const { agent_id } = checked( createdSchema, output );
		try {
			await writeMemory( agent_id, 'Identity', introduction( name ) );
			await writeMemory( agent_id, 'Job', job );
		} catch ( error ) {
			await run( 'datamachine/delete-agent', { agent_id, delete_files: true } ).catch(
				() => undefined
			);
			throw error;
		}
		return { success: true } as const;
	}
	throw failure();
}

export async function readSiteBot(
	input: Record< string, string >,
	runAbility: RunAbility
): Promise< SiteBotDetails > {
	const { run, checked, requireAdmin, getAgent, readMemory } = siteBotAccess( 'read', runAbility );
	await requireAdmin();
	const agent = checked( nameSchema, input.agent );
	const { agent_id } = await getAgent( agent );
	const job = await readMemory( agent_id, 'Job' );
	const listed = await run( 'datamachine/list-agent-skills', { agent } );
	if ( missingAbility( listed ) ) return { job };
	const { own, shared } = checked( skillsSchema, listed );
	const skills = await Promise.all(
		own.map( ( { name } ) => run( 'datamachine/get-agent-skill', { agent, name } ) )
	);
	if ( skills.some( missingAbility ) ) return { job };
	return { job, ownSkills: skills.map( ( skill ) => checked( skillSchema, skill ) ), shared };
}

export async function updateSiteBot( input: Record< string, string >, runAbility: RunAbility ) {
	const { run, failure, checked, requireAdmin, getAgent, readMemory, writeMemory } = siteBotAccess(
		'update',
		runAbility
	);
	await requireAdmin();
	const agent = checked( nameSchema, input.agent );
	let json: unknown;
	try {
		json = JSON.parse( input.changes );
	} catch ( cause ) {
		throw failure( undefined, cause );
	}
	const { name, job, sharedSkills, ownSkills }: SiteBotChanges = checked( changesSchema, json );
	if ( name !== undefined || job !== undefined ) {
		const { agent_id, agent_name } = await getAgent( agent );
		if ( job !== undefined ) await writeMemory( agent_id, 'Job', job );
		if ( name !== undefined && name !== agent_name ) {
			if ( ( await readMemory( agent_id, 'Identity' ) ) === introduction( agent_name ) ) {
				await writeMemory( agent_id, 'Identity', introduction( name ) );
			}
			checked(
				updatedSchema,
				await run( 'datamachine/update-agent', { agent_id, agent_name: name } )
			);
		}
	}
	if ( sharedSkills !== undefined ) {
		checked(
			updatedSchema,
			await run( 'datamachine/update-agent', {
				agent,
				skill_policy: { mode: 'explicit', allowed: sharedSkills },
			} )
		);
	}
	for ( const skill of ownSkills?.save ?? [] ) {
		checked( savedSkillSchema, await run( 'datamachine/save-agent-skill', { agent, ...skill } ) );
	}
	for ( const nameToRemove of ownSkills?.remove ?? [] ) {
		checked(
			savedSkillSchema,
			await run( 'datamachine/delete-agent-skill', { agent, name: nameToRemove } )
		);
	}
	return { success: true } as const;
}

export async function deleteSiteBot( input: Record< string, string >, runAbility: RunAbility ) {
	const { run, checked, requireAdmin, lookupAgent } = siteBotAccess( 'delete', runAbility );
	const alreadyGone = () => ( {
		success: true as const,
		message: failureMessage( 'agent_not_found', 'delete' ),
	} );
	await requireAdmin();
	const lookup = await lookupAgent( checked( nameSchema, input.agent ) );
	if ( siteAbilityError( lookup ) === 'agent_not_found' ) return alreadyGone();
	const {
		agent: { agent_id },
	} = checked( agentSchema, lookup );
	const output = await run( 'datamachine/delete-agent', { agent_id, delete_files: true } );
	return siteAbilityError( output ) === 'agent_not_found'
		? alreadyGone()
		: checked( writtenSchema, output );
}
