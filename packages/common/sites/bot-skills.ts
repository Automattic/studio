import { z } from 'zod';
import { SKILL_NAME_MAX_LENGTH, SKILL_NAME_PATTERN } from '@studio/common/lib/skill-draft';

// The home's cached copy of an agent-owned skill, without its companion files.
export const botSkillSchema = z.object( {
	name: z.string().max( SKILL_NAME_MAX_LENGTH ).regex( SKILL_NAME_PATTERN ),
	description: z.string(),
	instructions: z.string(),
} );

export type BotSkill = z.infer< typeof botSkillSchema >;

export interface BotSkills {
	shared: string[];
	own: BotSkill[];
}
