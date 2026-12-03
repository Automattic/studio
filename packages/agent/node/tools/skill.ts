import { readUserSkillInstructions, type UserSkill } from '@studio/common/lib/user-skills';
import { Type } from 'typebox';
import { findSkill, loadSkills, type Skill } from '@studio/agent/node/skills';
import { defineTool, READ_ONLY, type StudioToolDefinition } from './define-tool';
import type { ToolResultSkill } from '@studio/agent/protocol/tools';

export function renderSkill( name: string ): string {
	const skill = findSkill( name );
	if ( ! skill ) {
		throw new Error( `Unknown skill: ${ name }` );
	}
	return skill.body;
}

// A skill as the agent's app serves it itself, where it arrives without the rules
// studio_instructions returns.
export function renderHostSkill( name: string ): string {
	return `If you have not called the \`studio_instructions\` tool in this conversation yet, call it first and follow what it returns for the rest of the session. Then follow this runbook.\n\n${ renderSkill(
		name
	) }`;
}

export async function renderUserSkill( skill: UserSkill ): Promise< string > {
	const instructions = await readUserSkillInstructions( skill );
	return `This skill is the user's own, in ${ skill.directory }. The files its instructions name are in that folder.\n\n${ instructions }`;
}

// The user's skills an agent can pick: Studio's names are reserved, and a skill without a
// description gives the model nothing to pick it by.
export const selectUserSkills = ( userSkills: UserSkill[] ): UserSkill[] =>
	userSkills.filter( ( skill ) => skill.description && ! findSkill( skill.name ) );

interface SkillToolOptions {
	// Skills that need tools the host lacks.
	excluded?: string[];
	// The user's own skills, for the active site and for all sites.
	userSkills?: UserSkill[];
	// Receives each loaded Studio skill, so the runtime can make its tools available.
	onLoad?: ( skill: Skill ) => void;
}

// Returns `null` when no skills are discovered so the caller skips
// registering the tool entirely.
export function createSkillTool( {
	excluded = [],
	userSkills = [],
	onLoad,
}: SkillToolOptions = {} ): StudioToolDefinition | null {
	const skills = loadSkills().filter( ( skill ) => ! excluded.includes( skill.name ) );
	if ( skills.length === 0 ) return null;

	const ownSkills = selectUserSkills( userSkills );
	const skillIndex = skills
		.map(
			( s ) =>
				`- ${ s.name }: ${ s.description }${
					s.tools.length > 0 ? ` (brings ${ s.tools.join( ', ' ) })` : ''
				}`
		)
		.join( '\n' );
	const ownIndex = ownSkills.length
		? `\n\nThe user's own skills, to load when the request matches one's description or the user's message starts with \`/\` and its name:\n${ ownSkills
				.map( ( skill ) => `- ${ skill.name }: ${ skill.description }` )
				.join( '\n' ) }`
		: '';
	const names = [ ...skills, ...ownSkills ].map( ( skill ) => skill.name );

	return defineTool(
		'Skill',
		`Loads a skill: the runbook for one of Studio's workflows, and the tools it brings, which are available from then on.\n\nSkills:\n${ skillIndex }${ ownIndex }`,
		{
			name: Type.Enum( names, { description: 'The name of the skill to load.' } ),
		},
		async ( args ) => {
			const ownSkill = ownSkills.find( ( skill ) => skill.name === args.name );
			const studioSkill = ownSkill ? undefined : findSkill( args.name );
			let text = ownSkill ? await renderUserSkill( ownSkill ) : renderSkill( args.name );
			if ( studioSkill ) {
				onLoad?.( studioSkill );
				if ( studioSkill.tools.length > 0 ) {
					text += `\n\nNow available: ${ studioSkill.tools.join( ', ' ) }.`;
				}
			}
			const skill: ToolResultSkill = {
				name: args.name,
				description: ( ownSkill ?? studioSkill )?.description ?? '',
			};
			return { content: [ { type: 'text' as const, text } ], details: { skill } };
		},
		{ annotations: READ_ONLY }
	);
}
