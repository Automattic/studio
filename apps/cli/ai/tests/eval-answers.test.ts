import { describe, expect, it } from 'vitest';
import { createScriptedUser, DISMISSED, type EvalAnswers } from 'cli/ai/eval-answers';
import type { AskUserQuestion } from '@studio/agent/node/types';

const confirmation = ( question: string ): AskUserQuestion => ( {
	question,
	options: [
		{ label: 'Approve', description: '' },
		{ label: 'Decline', description: '' },
	],
	allowFreeForm: false,
} );

const openQuestion = ( question: string ): AskUserQuestion => ( {
	question,
	options: [
		{ label: 'Install Jetpack', description: '' },
		{ label: 'Skip the form', description: '' },
	],
	allowFreeForm: true,
} );

const userWhoDelegates: EvalAnswers = [
	{ when: 'Classic Theme', label: 'Decline' },
	{ label: 'Whatever you think is best.' },
];

describe( 'createScriptedUser', () => {
	it.each( [
		{
			name: 'the answer whose question it matches',
			answers: userWhoDelegates,
			asked: [ confirmation( 'Make "yoga" a classic theme?' ) ],
			expected: [ 'Decline' ],
		},
		{
			name: 'a typed answer to a question that takes one, whatever its order',
			answers: userWhoDelegates,
			asked: [
				openQuestion( 'Should I install Jetpack for the contact form?' ),
				confirmation( 'Make "yoga" a classic theme?' ),
			],
			expected: [ 'Whatever you think is best.', 'Decline' ],
		},
		{
			name: 'a dismissal where the only answer is not one of its options',
			answers: userWhoDelegates,
			asked: [ confirmation( 'Push the local site "Lotus" to example.com?' ) ],
			expected: [ undefined ],
		},
		{
			name: 'the same answer to every question it fits',
			answers: [ { label: 'Cancel' } ],
			asked: [ openQuestion( 'Which site?' ), openQuestion( 'Which theme?' ) ],
			expected: [ 'Cancel', 'Cancel' ],
		},
		{
			name: 'a dismissal with no answers',
			answers: [],
			asked: [ openQuestion( 'Update this site or create a new one?' ) ],
			expected: [ undefined ],
		},
	] )( 'gives $name', async ( { answers, asked, expected } ) => {
		const user = createScriptedUser( answers );
		const given = await user.onAskUser( asked );
		expect( asked.map( ( { question } ) => given[ question ] ) ).toEqual( expected );
		expect( user.questions.map( ( { answer } ) => answer ) ).toEqual(
			expected.map( ( answer ) => answer ?? DISMISSED )
		);
	} );

	it( 'types the answer to a question the agent asked in its reply', () => {
		const user = createScriptedUser( userWhoDelegates );
		const reply =
			"**What's the name of your business?** Answer with it and I'll get right to work.";
		expect( user.reply( reply ) ).toBe( 'Whatever you think is best.' );
		expect( user.questions ).toEqual( [
			{ question: reply, options: [], answer: 'Whatever you think is best.' },
		] );
	} );
} );
