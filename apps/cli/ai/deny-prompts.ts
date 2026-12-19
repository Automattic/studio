import type { AskUserQuestion } from '@studio/agent/node';

const DENIED =
	'Denied: this run is unattended, so no one is here to approve. Go on with the rest of the task without it.';
const UNANSWERED =
	'No answer: this run is unattended, so no one is here to reply. Go on only with what is safe without the answer, and end your reply with the question.';

// Answers the agent's questions in a run nobody is watching: a confirmation card is declined
// and a question goes unanswered, so the turn goes on to its end.
export async function denyPrompts(
	questions: AskUserQuestion[]
): Promise< Record< string, string > > {
	return Object.fromEntries(
		questions.map( ( { question, confirmation } ) => [
			question,
			confirmation ? DENIED : UNANSWERED,
		] )
	);
}
