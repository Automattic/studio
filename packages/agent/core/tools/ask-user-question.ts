import { Type } from 'typebox';
import { defineTool, READ_ONLY, type StudioToolDefinition } from './define-tool';
import type { AskUserQuestion, ShowQuestionsHandler } from '@studio/agent/core/types';

function toQuestions(
	questions: Array< Omit< AskUserQuestion, 'allowFreeForm' | 'confirmation' > >
): AskUserQuestion[] {
	return questions.map( ( q ) => ( {
		question: q.question,
		options: q.options,
		multiSelect: q.multiSelect,
		allowFreeForm: true,
	} ) );
}

const QUESTIONS_SCHEMA = {
	questions: Type.Array(
		Type.Object( {
			question: Type.String( { description: 'The question to ask the user.' } ),
			options: Type.Array(
				Type.Object( {
					label: Type.String( { description: 'Short option label (1-5 words).' } ),
					description: Type.String( {
						description: 'One-sentence explanation of what this option means.',
					} ),
				} ),
				{ description: '2-4 predefined options for the user to choose from.' }
			),
			multiSelect: Type.Optional(
				Type.Boolean( { description: 'Let the user pick several options.' } )
			),
		} ),
		{ description: '1-4 questions to ask in a single batch.' }
	),
};

// Factory because the tool closes over `onAskUser` (the active AiChatUI
// instance), same pattern as `wpcom-request.ts` closing over token + siteId.
export function createAskUserQuestionTool(
	onAskUser: ( questions: AskUserQuestion[] ) => Promise< Record< string, string > >
): StudioToolDefinition {
	return defineTool(
		'AskUserQuestion',
		'Ask the user 1–4 multiple-choice questions and wait for their answers. Use this whenever you need a clarification, preference, or selection from the user — instead of asking inline in prose. Each question must include 2–4 short option labels with a one-sentence description for each. Do not add a generic "Other" option; users can reply in their own words. Returns a map of question text → selected option label (or a typed answer or an indication that the user skipped the question). Set `multiSelect: true` when several options can apply; the answer is then the picked labels joined with ", ".',
		QUESTIONS_SCHEMA,
		async ( args ) => {
			const answers = await onAskUser( toQuestions( args.questions ) );
			return {
				content: [ { type: 'text' as const, text: JSON.stringify( answers ) } ],
			};
		},
		{ annotations: READ_ONLY }
	);
}

// The same tool for a host that shows the questions in the chat: the call ends the turn, and
// the user answers with their next message, by picking options or in their own words.
export function createShowQuestionsTool(
	onShowQuestions: ShowQuestionsHandler
): StudioToolDefinition {
	return defineTool(
		'AskUserQuestion',
		'Ask the user 1–4 multiple-choice questions and end your turn. Use this for choices you can make on the user’s behalf. Put your best recommendation first for each question, without adding "Recommended" to the label. Skip or a countdown can accept the first option alone, even for multi-select. That is never permission to act. For required input such as which site to change, ask in plain text and wait. Use confirm_action for actions needing approval. Each question must include 2–4 short option labels with a one-sentence description for each. Do not add a generic "Other" option; users can reply in their own words. Call it alone, as the last thing in your turn: the questions show in the chat and the user answers in their next message. That message holds the picked option labels, one "question → answer" line per question when there are several, or their own words: match those to the questions yourself, and ask again only about what is still unclear. Set `multiSelect: true` when several options can apply; the answer is then the picked labels joined with ", ".',
		QUESTIONS_SCHEMA,
		async ( args ) => {
			if (
				! args.questions.length ||
				args.questions.length > 4 ||
				args.questions.some(
					( q ) => q.options.length < 2 || q.options.length > 4 || ! q.options[ 0 ].label.trim()
				)
			)
				throw new Error( 'Provide 1–4 questions with 2–4 options each, recommended option first.' );
			const recommendationId = crypto.randomUUID();
			await onShowQuestions(
				toQuestions( args.questions ).map( ( q ) => ( { ...q, recommendationId } ) )
			);
			return {
				content: [
					{
						type: 'text' as const,
						text: 'The questions are shown to the user. End your turn now without more text or tool calls: their next message is the answer.',
					},
				],
				terminate: true,
			};
		},
		{ annotations: READ_ONLY }
	);
}
