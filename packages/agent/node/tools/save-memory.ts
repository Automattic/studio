import { textResult } from '@studio/agent/core/tools/utils';
import { defineTool, LOCAL_OVERWRITE } from '@studio/agent/core/tools/define-tool';
import { Type } from 'typebox';
import type { MemoryChange } from '@studio/agent/core/system-prompt';

/** Changes the files of the bot that replies, or the user's own, and no other bot's. */
export const createSaveMemoryTool = ( save: ( change: MemoryChange ) => Promise< void > ) =>
	defineTool(
		'save_memory',
		'Changes one section of a file you get in every chat. Keep each fact short, and correct or remove what is no longer true.',
		{
			file: Type.Enum( [ 'MEMORY.md', 'USER.md', 'SOUL.md' ], {
				description:
					'`MEMORY.md` is what you know. `USER.md` is about the user, such as their name, work and preferences: all their bots read it, and they can edit it. `SOUL.md` is who you are and how you work: change it only when the user asks for that.',
			} ),
			section: Type.String( {
				minLength: 1,
				description: 'The section’s heading, without `##`. A new heading starts a new section.',
			} ),
			content: Type.String( { description: 'What to write, in Markdown.' } ),
			mode: Type.Enum( [ 'append', 'set' ], {
				description:
					'`append` adds to the section. `set` replaces everything in it, so include what should stay.',
			} ),
		},
		async ( change ) => {
			await save( change );
			return textResult( `Saved in “${ change.section }” of ${ change.file }.` );
		},
		{ annotations: LOCAL_OVERWRITE, promptSnippet: 'Change what you know in every chat' }
	);
