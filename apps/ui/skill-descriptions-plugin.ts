import path from 'node:path';
import { getAiSkillCommands } from '../../packages/agent/protocol/slash-commands';
import { readSkillsFolder } from '../../packages/common/lib/user-skills';
import type { Plugin } from 'vite';

// Bundle the composer skills' descriptions without shipping their instructions to the renderer.
export function skillDescriptionsPlugin(): Plugin {
	const id = 'virtual:composer-skill-descriptions';
	const folder = path.resolve( import.meta.dirname, '../../packages/agent/node/skills' );
	return {
		name: 'studio-composer-skill-descriptions',
		resolveId( source ) {
			if ( source === id ) return '\0' + id;
		},
		async load( source ) {
			if ( source !== '\0' + id ) return;
			const skills = await readSkillsFolder( folder );
			const descriptions = getAiSkillCommands().map( ( { name } ) => {
				const skill = skills.find( ( item ) => item.name === name );
				if ( ! skill?.description ) throw new Error( `Missing description in ${ name }/SKILL.md` );
				this.addWatchFile( path.join( skill.directory, 'SKILL.md' ) );
				return [ name, skill.description ];
			} );
			return `export default new Map(${ JSON.stringify( descriptions ) })`;
		},
	};
}
