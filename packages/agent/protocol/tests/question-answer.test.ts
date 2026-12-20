import { expect, it } from 'vitest';
import {
	formatQuestionAnswers,
	parseQuestionAnswers,
} from '@studio/agent/protocol/sessions/question-answer';

it( 'reads back the answers it wrote, and leaves out the questions with none', () => {
	const text = formatQuestionAnswers( [
		{ question: 'Which palette?', answer: 'Coral, Blue' },
		{ question: 'Layout: wide or narrow?', answer: 'Wide' },
	] );

	expect( text ).toBe( 'Which palette? → Coral, Blue\nLayout: wide or narrow? → Wide' );
	expect(
		parseQuestionAnswers( text, [ 'Which palette?', 'Which font?', 'Layout: wide or narrow?' ] )
	).toEqual( { 'Which palette?': 'Coral, Blue', 'Layout: wide or narrow?': 'Wide' } );
	expect( parseQuestionAnswers( 'Something warm, please', [ 'Which palette?' ] ) ).toEqual( {} );
} );
