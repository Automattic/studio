import { isStudioCustomEntryOfType } from './entry-types';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';

export function resolveBatchedAnswerForQuestion(
	entries: SessionEntry[],
	entryIndex: number
): string | undefined {
	// Older transcripts store batched question answers as following
	// `ask_user` prompts, in the same order as the question entries.
	let batchPosition = 0;
	for ( let index = entryIndex - 1; index >= 0; index -= 1 ) {
		if ( ! isStudioCustomEntryOfType( entries[ index ], 'studio.agent_question' ) ) {
			break;
		}
		batchPosition += 1;
	}

	let batchSize = batchPosition + 1;
	let index = entryIndex + 1;
	while (
		index < entries.length &&
		isStudioCustomEntryOfType( entries[ index ], 'studio.agent_question' )
	) {
		batchSize += 1;
		index += 1;
	}

	const answers: string[] = [];
	for ( ; index < entries.length && answers.length < batchSize; index += 1 ) {
		const entry = entries[ index ];
		if (
			isStudioCustomEntryOfType( entry, 'studio.agent_question' ) ||
			isStudioCustomEntryOfType( entry, 'studio.turn_closed' )
		) {
			break;
		}
		if ( ! isStudioCustomEntryOfType( entry, 'studio.user_prompt' ) ) {
			continue;
		}
		const data = entry.data;
		if ( data?.source !== 'ask_user' ) {
			break;
		}
		answers.push( data.text );
	}

	if ( answers.length !== batchSize ) {
		return undefined;
	}
	return answers[ batchPosition ];
}

const ANSWER_SEPARATOR = ' → ';

// Indent continuation lines so they cannot be mistaken for the next question.
export function formatQuestionAnswers(
	answers: Array< { question: string; answer: string } >
): string {
	return answers
		.map(
			( { question, answer } ) =>
				`${ question }${ ANSWER_SEPARATOR }${ answer.replace( /\n/g, '\n  ' ) }`
		)
		.join( '\n' );
}

// A multi-select question also defaults to its first option alone.
export function recommendedResponse(
	questions: { question: string; options: { label: string }[] }[],
	picks: Record< string, string > = {}
) {
	const recommendedAnswers: number[] = [];
	const answers = questions.map( ( { question, options }, index ) => {
		const selected = picks[ question ];
		if ( ! selected ) recommendedAnswers.push( index );
		return { question, answer: selected || options[ 0 ].label };
	} );
	return {
		text: answers.length === 1 ? answers[ 0 ].answer : formatQuestionAnswers( answers ),
		recommendedAnswers,
	};
}

export function parseQuestionAnswers(
	text: string,
	questions: string[]
): Record< string, string > {
	const answers: Record< string, string > = {};
	for ( const line of text.split( /\n(?! {2})/ ) ) {
		const question = questions.find( ( candidate ) =>
			line.startsWith( candidate + ANSWER_SEPARATOR )
		);
		if ( question && ! ( question in answers ) ) {
			answers[ question ] = line
				.slice( question.length + ANSWER_SEPARATOR.length )
				.replace( /\n {2}/g, '\n' );
		}
	}
	return answers;
}
