import path from 'node:path';
import { getAiSkillCommands } from '../../packages/agent/protocol/slash-commands.ts';
import { readSkillsFolder } from '../../packages/common/lib/user-skills.ts';
import type { Plugin } from 'vite';

// Bundle skill descriptions for the composer and bot picker without shipping instructions.
export function skillDescriptionsPlugin(): Plugin {
	const id = 'virtual:composer-skill-descriptions';
	const folder = path.resolve( import.meta.dirname, '../../packages/agent/core/skills' );
	return {
		name: 'studio-composer-skill-descriptions',
		resolveId( source ) {
			if ( source === id ) return '\0' + id;
		},
		async load( source ) {
			if ( source !== '\0' + id ) return;
			const skills = await readSkillsFolder( folder );
			const descriptions = skills.map( ( { name, description, directory } ) => {
				this.addWatchFile( path.join( directory, 'SKILL.md' ) );
				return [ name, description ] as const;
			} );
			const catalog = new Map( descriptions );
			for ( const { name } of getAiSkillCommands() ) {
				if ( ! catalog.get( name ) ) throw new Error( `Missing description in ${ name }/SKILL.md` );
			}
			return `export default new Map(${ JSON.stringify( descriptions ) })`;
		},
	};
}
