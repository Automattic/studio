import { Type } from 'typebox';
import { renderDesignCatalogIndex } from '@studio/agent/core/design-catalog';
import { platform } from '@studio/agent/core/platform';
import { findSkill, loadSkills } from '@studio/agent/core/skills';
import { defineTool, READ_ONLY, type StudioToolDefinition } from './define-tool';
import type { ToolResultSkill } from '@studio/agent/protocol/tools';
import type { BotSkills } from '@studio/common/sites/bot-skills';
import type { UserSkill } from '@studio/common/lib/user-skills';

export function renderSkill( name: string ): string {
	const skill = findSkill( name );
	if ( ! skill ) {
		throw new Error( `Unknown skill: ${ name }` );
	}
	return renderDesignCatalogIndex( skill.body );
}

// A skill as the agent's app serves it itself, where it arrives without the rules
// studio_instructions returns.
export function renderHostSkill( name: string ): string {
	return `If you have not called the \`studio_instructions\` tool in this conversation yet, call it first and follow what it returns for the rest of the session. Then follow this runbook.\n\n${ renderSkill(
		name
	) }`;
}

export async function renderUserSkill( skill: UserSkill ): Promise< string > {
	const instructions = await platform().readUserSkill( skill );
	return `This skill is the user's own, in ${ skill.directory }. The files its instructions name are in that folder.\n\n${ instructions }`;
}

// The user's skills an agent can pick: Studio's names are reserved, and a skill without a
// description gives the model nothing to pick it by.
export const selectUserSkills = ( userSkills: UserSkill[] ): UserSkill[] =>
	userSkills.filter( ( skill ) => skill.description && ! findSkill( skill.name ) );

const renderIndex = ( skills: { name: string; description: string }[] ) =>
	skills.map( ( skill ) => `- ${ skill.name }: ${ skill.description }` ).join( '\n' );

// Returns `null` when no skills are discovered so the caller skips
// registering the tool entirely. `excluded` skills need tools the host lacks.
// `userSkills` are the user's own, for the active site and for all sites. With `botSkills`, it has only
// those and the ones picked from Studio's and the user's.
export function createSkillTool(
	excluded: string[] = [],
	userSkills: UserSkill[] = [],
	botSkills?: BotSkills
): StudioToolDefinition | null {
	if ( botSkills ) {
		const available = new Map<
			string,
			{ name: string; description: string; read: () => string | Promise< string > }
		>();
		for ( const skill of loadSkills() ) {
			if ( botSkills.shared.includes( skill.name ) && ! excluded.includes( skill.name ) ) {
				available.set( skill.name, { ...skill, read: () => renderSkill( skill.name ) } );
			}
		}
		for ( const skill of selectUserSkills( userSkills ) ) {
			if ( botSkills.shared.includes( skill.name ) ) {
				available.set( skill.name, { ...skill, read: () => renderUserSkill( skill ) } );
			}
		}
		for ( const skill of botSkills.own ) {
			available.set( skill.name, { ...skill, read: () => skill.instructions } );
		}
		if ( ! available.size ) return null;
		return defineTool(
			'Skill',
			`Load the instructions for a skill before starting the work its description covers, or when the user asks for it by name.\n\nAvailable skills:\n${ renderIndex(
				[ ...available.values() ]
			) }`,
			{
				name: Type.Enum( [ ...available.keys() ], {
					description: 'The name of the skill to load.',
				} ),
			},
			async ( { name } ) => {
				const skill = available.get( name );
				if ( ! skill ) throw new Error( `Unknown skill: ${ name }` );
				return {
					content: [ { type: 'text' as const, text: await skill.read() } ],
					details: { skill: { name, description: skill.description } },
				};
			},
			{ annotations: READ_ONLY }
		);
	}
	const skills = loadSkills().filter( ( skill ) => ! excluded.includes( skill.name ) );
	if ( skills.length === 0 ) return null;

	const ownSkills = selectUserSkills( userSkills );
	const ownIndex = ownSkills.length
		? `The user's own skills:\n${ renderIndex(
				ownSkills
		  ) }\n\nLoad one of the user's own skills when the request matches its description, or when the user's message starts with \`/\` and its name.\n\n`
		: '';
	const names = [ ...skills, ...ownSkills ].map( ( skill ) => skill.name );

	return defineTool(
		'Skill',
		`Load the full runbook for a workflow skill. Each skill bundles step-by-step instructions you must follow at a specific point during a build; this tool returns that runbook as a tool result so you can read and apply it.\n\nAvailable skills:\n${ renderIndex(
			skills
		) }\n\n${ ownIndex }Call this BEFORE you start the workflow the skill covers — not after. Once loaded, treat the returned instructions as part of your system prompt for the chat: a skill already loaded in this chat stays in force, so do not load it again.`,
		{
			name: Type.Enum( names, { description: 'The name of the skill to load.' } ),
		},
		async ( args ) => {
			const ownSkill = ownSkills.find( ( skill ) => skill.name === args.name );
			const text = ownSkill ? await renderUserSkill( ownSkill ) : renderSkill( args.name );
			const skill: ToolResultSkill = {
				name: args.name,
				description: ( ownSkill ?? findSkill( args.name ) )?.description ?? '',
			};
			return { content: [ { type: 'text' as const, text } ], details: { skill } };
		},
		{ annotations: READ_ONLY }
	);
}
