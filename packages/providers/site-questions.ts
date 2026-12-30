import { z } from 'zod';

const nonEmpty = z.string().refine( ( value ) => !! value.trim() );

export const siteQuestionMetadata = {
	input_required: z
		.object( {
			text: nonEmpty,
			choices: z.array( z.object( { label: nonEmpty, description: z.string().optional() } ) ),
			multiple: z.boolean(),
			allow_text: z.boolean(),
			max_files: z.number().int().nonnegative(),
			state: z.enum( [ 'open', 'answered', 'cancelled' ] ),
		} )
		.refine(
			( { choices, allow_text, max_files } ) =>
				( choices.length > 0 || allow_text || max_files > 0 ) &&
				new Set( choices.map( ( { label } ) => label ) ).size === choices.length
		)
		.optional()
		.catch( undefined ),
	answer_to: nonEmpty.optional().catch( undefined ),
};
