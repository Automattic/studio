/// <reference types="vite/client" />

export interface Skill {
	name: string;
	description: string;
	body: string;
	// A top-level skill: something users ask for directly (`user-invokable: true`),
	// as opposed to a runbook other skills load. Plugins expose these as their own skills.
	userInvokable: boolean;
	// The live sites this skill is the runbook for: a provider's (`live: wpcom`), or those whose
	// server the host opened, whatever their provider (`live: server`). The system prompt carries it
	// when the active site is one of them.
	live?: string;
}

// Every file of every skill, by its path from here (`./skills/<name>/…`),
// bundled as text so the skills load the same in Node and in a browser.
const SKILL_FILES = import.meta.glob< string >( './skills/**/*.{md,php,js,css,txt}', {
	query: '?raw',
	import: 'default',
	eager: true,
} );

function parseSkillFile( contents: string ): Skill | null {
	const match = contents.match( /^---\n([\s\S]*?)\n---\n([\s\S]*)$/ );
	if ( ! match ) return null;
	const [ , frontmatter, body ] = match;

	const name = frontmatter.match( /^name:\s*(.+)$/m )?.[ 1 ]?.trim();
	const description = frontmatter.match( /^description:\s*(.+)$/m )?.[ 1 ]?.trim();
	if ( ! name || ! description ) return null;

	const userInvokable = /^user-invokable:\s*true\s*$/m.test( frontmatter );
	const live = frontmatter.match( /^live:\s*(.+)$/m )?.[ 1 ]?.trim();
	return { name, description, body: body.trim(), userInvokable, ...( live && { live } ) };
}

// The files in one folder of a skill, such as `skillFiles( 'taxonomist', 'scripts' )`,
// as [ name, contents ] pairs sorted by name.
export function skillFiles( skillName: string, folder: string ): [ string, string ][] {
	const prefix = `./skills/${ skillName }/${ folder }/`;
	return Object.entries( SKILL_FILES )
		.filter(
			( [ file ] ) => file.startsWith( prefix ) && ! file.slice( prefix.length ).includes( '/' )
		)
		.map( ( [ file, contents ] ): [ string, string ] => [ file.slice( prefix.length ), contents ] )
		.sort( ( [ a ], [ b ] ) => a.localeCompare( b ) );
}

let cachedSkills: Skill[] | null = null;

// The skills in `skills/<name>/SKILL.md`, in folder order.
export function loadSkills(): Skill[] {
	cachedSkills ??= Object.keys( SKILL_FILES )
		.filter( ( file ) => /^\.\/skills\/[^/]+\/SKILL\.md$/.test( file ) )
		.sort()
		.flatMap( ( file ) => parseSkillFile( SKILL_FILES[ file ] ) ?? [] );
	return cachedSkills;
}

export function findSkill( name: string ): Skill | undefined {
	return loadSkills().find( ( skill ) => skill.name === name );
}

export function findLiveSkill( sites: string ): Skill | undefined {
	return loadSkills().find( ( skill ) => skill.live === sites );
}
