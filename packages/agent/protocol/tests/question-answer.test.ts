import { expect, it } from 'vitest';
import {
	formatQuestionAnswers,
	recommendedResponse,
	parseQuestionAnswers,
} from '@studio/agent/protocol/sessions/question-answer';

it( 'uses the first option alone for a single skipped question', () => {
	expect(
		recommendedResponse( [
			{ question: 'Color?', options: [ { label: 'Blue' }, { label: 'Pink' } ] },
		] )
	).toEqual( { text: 'Blue', recommendedAnswers: [ 0 ] } );
} );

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

it( 'keeps multiline answers together, even if a line looks like another answer', () => {
	const text = formatQuestionAnswers( [
		{ question: 'Headline?', answer: 'First line\nSize? → Medium\n\nLast line' },
		{ question: 'Size?', answer: 'Large' },
	] );
	expect( parseQuestionAnswers( text, [ 'Headline?', 'Size?' ] ) ).toEqual( {
		'Headline?': 'First line\nSize? → Medium\n\nLast line',
		'Size?': 'Large',
	} );
} );
