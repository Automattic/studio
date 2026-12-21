import { SKIPPED_QUESTION, STOPPED_WITHOUT_ANSWER } from '@studio/agent/protocol/tools';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import {
	loadedSession,
	renderConversation,
	renderInteractiveConversation,
} from '@/features/chats/session-view/conversation/test-render';
import { agentQuestionEntry, askUserAnswerEntry } from '@/test/session-entries';
import type { SessionEntry } from '@/data/core';

function multiSelectEntry( question: string, options: string[] ) {
	const entry = agentQuestionEntry( question, options, 'q-multi' ) as SessionEntry & {
		data: object;
	};
	return { ...entry, data: { ...entry.data, multiSelect: true } } as SessionEntry;
}

describe( 'Conversation Ask User questions', () => {
	it( 'keeps links in the question and sends the original question when answering', () => {
		const question = 'Should I open [the site](https://example.org) now?';
		const onAnswer = vi.fn();
		renderInteractiveConversation(
			loadedSession( [ agentQuestionEntry( question, [ 'Yes', 'No' ] ) ] ),
			[ question ],
			onAnswer
		);
		const group = screen.getByRole( 'group', { name: 'Should I open the site now?' } );
		expect( within( group ).getByRole( 'link', { name: 'the site' } ) ).toHaveAttribute(
			'href',
			'https://example.org'
		);
		fireEvent.click( within( group ).getByRole( 'radio', { name: 'Yes' } ) );
		expect( onAnswer ).toHaveBeenCalledWith( question, 'Yes' );
	} );

	describe( 'live batches', () => {
		let scrollBy: MockInstance< typeof window.scrollBy >;

		beforeEach( () => {
			scrollBy = vi.spyOn( window, 'scrollBy' ).mockImplementation( () => {} );
			// Every question sits just below the fold, under the composer.
			vi.spyOn( HTMLElement.prototype, 'getBoundingClientRect' ).mockReturnValue( {
				top: window.innerHeight + 24,
				bottom: window.innerHeight + 124,
			} as DOMRect );
		} );

		afterEach( () => {
			vi.useRealTimers();
			vi.restoreAllMocks();
		} );

		const advance = ( ms: number ) => act( async () => vi.advanceTimersByTime( ms ) );

		it( 'advances on selection and preserves answers when navigating back', async () => {
			vi.useFakeTimers();
			const onAnswerQuestion = vi.fn();
			renderInteractiveConversation(
				loadedSession( [
					agentQuestionEntry( 'Install Jetpack?', [ 'Yes', 'No' ], 'q1' ),
					agentQuestionEntry( 'Activate dark mode?', [ 'Yes', 'No' ], 'q2' ),
					agentQuestionEntry( 'Pick a layout?', [ 'Grid', 'List' ], 'q3' ),
				] ),
				[ 'Install Jetpack?', 'Activate dark mode?', 'Pick a layout?' ],
				onAnswerQuestion
			);
			const firstQuestion = screen.getByRole( 'group', { name: 'Install Jetpack?' } );
			expect( within( firstQuestion ).getByRole( 'button', { name: 'Skip' } ) ).toBeVisible();
			fireEvent.click( screen.getByRole( 'radio', { name: 'Yes' } ) );
			expect( onAnswerQuestion ).toHaveBeenCalledWith( 'Install Jetpack?', 'Yes' );
			await advance( 20 );
			expect( screen.getByRole( 'group', { name: 'Activate dark mode?' } ) ).toHaveFocus();
			fireEvent.click( screen.getByRole( 'radio', { name: 'Yes' } ) );
			const lastQuestion = screen.getByRole( 'group', { name: 'Pick a layout?' } );
			expect( within( lastQuestion ).getByRole( 'button', { name: 'Skip' } ) ).toBeVisible();
			fireEvent.click( screen.getByRole( 'button', { name: 'Back' } ) );
			expect( screen.getByRole( 'group', { name: 'Activate dark mode?' } ) ).toBeVisible();
			fireEvent.click( screen.getByRole( 'button', { name: 'Back' } ) );
			expect( screen.getByRole( 'radio', { name: 'Yes' } ) ).toBeChecked();
			expect( screen.getByRole( 'button', { name: 'Back' } ) ).toHaveAttribute(
				'aria-disabled',
				'true'
			);
			expect( screen.getByRole( 'button', { name: 'Next' } ) ).not.toHaveAttribute(
				'aria-disabled',
				'true'
			);
			fireEvent.click( screen.getByRole( 'radio', { name: 'No' } ) );
			expect( screen.getByRole( 'group', { name: 'Activate dark mode?' } ) ).toBeVisible();
			fireEvent.click( screen.getByRole( 'button', { name: 'Next' } ) );
			expect( onAnswerQuestion ).toHaveBeenCalledTimes( 3 );
			fireEvent.click( screen.getByRole( 'radio', { name: 'Grid' } ) );
			expect( screen.getAllByRole( 'definition' ).map( ( answer ) => answer.textContent ) ).toEqual(
				[ 'No', 'Yes', 'Grid' ]
			);
			expect( screen.queryByRole( 'radio' ) ).not.toBeInTheDocument();
		} );

		it( 'preserves a multi-select draft when going Back', () => {
			const onAnswerQuestion = vi.fn();
			renderInteractiveConversation(
				loadedSession( [
					agentQuestionEntry( 'Page?', [ 'Gallery', 'Contact' ], 'q1' ),
					multiSelectEntry( 'Layout?', [ 'Grid', 'List' ] ),
				] ),
				[ 'Page?', 'Layout?' ],
				onAnswerQuestion
			);
			fireEvent.click( screen.getByRole( 'radio', { name: 'Gallery' } ) );
			expect( onAnswerQuestion ).toHaveBeenCalledWith( 'Page?', 'Gallery' );
			fireEvent.click( screen.getByRole( 'checkbox', { name: 'Grid' } ) );
			fireEvent.click( screen.getByRole( 'button', { name: 'Back' } ) );
			expect( onAnswerQuestion ).toHaveBeenCalledTimes( 1 );
			fireEvent.click( screen.getByRole( 'radio', { name: 'Contact' } ) );
			expect( screen.getByRole( 'checkbox', { name: 'Grid' } ) ).toBeChecked();
			fireEvent.click( screen.getByRole( 'button', { name: 'Continue' } ) );
			expect( onAnswerQuestion.mock.calls ).toEqual( [
				[ 'Page?', 'Gallery' ],
				[ 'Page?', 'Contact' ],
				[ 'Layout?', 'Grid' ],
			] );
		} );

		it( 'submits a lone question immediately when an option is selected', () => {
			const onAnswerQuestion = vi.fn();
			renderInteractiveConversation(
				loadedSession( [ agentQuestionEntry( 'Page?', [ 'Gallery', 'Contact' ], 'q1' ) ] ),
				[ 'Page?' ],
				onAnswerQuestion
			);
			expect(
				within( screen.getByRole( 'group', { name: 'Page?' } ) ).queryByRole( 'button', {
					name: 'Send answers',
				} )
			).not.toBeInTheDocument();
			fireEvent.click( screen.getByRole( 'radio', { name: 'Gallery' } ) );
			expect( onAnswerQuestion ).toHaveBeenCalledWith( 'Page?', 'Gallery' );
			expect( screen.getByRole( 'definition' ) ).toHaveTextContent( 'Gallery' );
			expect( screen.queryByText( 'Contact' ) ).not.toBeInTheDocument();
			expect( onAnswerQuestion ).toHaveBeenCalledTimes( 1 );
		} );

		it( 'leaves the reading position alone when a question appears offscreen', async () => {
			vi.useFakeTimers();
			renderInteractiveConversation(
				loadedSession( [ agentQuestionEntry( 'Install Jetpack?', [ 'Yes', 'No' ], 'q1' ) ] ),
				[ 'Install Jetpack?' ],
				vi.fn()
			);

			await advance( 20 );

			expect( scrollBy ).not.toHaveBeenCalled();
		} );

		it.each( [
			{ reducedMotion: false, behavior: 'smooth' },
			{ reducedMotion: true, behavior: 'auto' },
		] )(
			'scrolls the next batched question into view (reduced motion: $reducedMotion)',
			async ( { reducedMotion, behavior } ) => {
				const matchMedia = window.matchMedia;
				vi.spyOn( window, 'matchMedia' ).mockImplementation( ( query ) => ( {
					...matchMedia( query ),
					matches: reducedMotion && query === '(prefers-reduced-motion: reduce)',
				} ) );
				vi.useFakeTimers();
				renderInteractiveConversation(
					loadedSession( [
						agentQuestionEntry( 'Install Jetpack?', [ 'Yes', 'No' ], 'q1' ),
						agentQuestionEntry( 'Activate dark mode?', [ 'Yes', 'No' ], 'q2' ),
					] ),
					[ 'Install Jetpack?', 'Activate dark mode?' ],
					vi.fn()
				);
				await advance( 20 );
				scrollBy.mockClear();
				fireEvent.click( screen.getByRole( 'radio', { name: 'Yes' } ) );
				await advance( 20 );
				expect( screen.getByRole( 'group', { name: 'Activate dark mode?' } ) ).toBeVisible();
				expect( scrollBy ).toHaveBeenCalledWith( { top: 220, behavior } );
			}
		);
	} );

	it( 'pairs each submitted answer with its question in chat', () => {
		renderConversation(
			loadedSession( [
				agentQuestionEntry( 'Install Jetpack?', [ 'Yes', 'No' ], 'q1' ),
				agentQuestionEntry( 'Activate dark mode?', [ 'Yes', 'No' ], 'q2' ),
				askUserAnswerEntry( 'a1', 'No' ),
				askUserAnswerEntry( 'a2', 'Yes' ),
			] )
		);

		const [ jetpack, darkMode ] = screen.getAllByRole( 'term' );
		expect( jetpack ).toHaveTextContent( 'Install Jetpack?' );
		expect( jetpack.nextElementSibling ).toHaveTextContent( 'No' );
		expect( darkMode ).toHaveTextContent( 'Activate dark mode?' );
		expect( darkMode.nextElementSibling ).toHaveTextContent( 'Yes' );
		expect( screen.queryByRole( 'radio' ) ).not.toBeInTheDocument();
		expect( screen.queryByRole( 'button', { name: /^Edit question/ } ) ).not.toBeInTheDocument();
		expect( screen.queryByText( /^Asking question/ ) ).not.toBeInTheDocument();
	} );

	it.each( [ false, true ] )( 'shows only the submitted answer (multiple: %s)', ( multiSelect ) => {
		const entry = agentQuestionEntry( 'Which pages?', [
			{ label: 'Gallery', description: 'Photos of the dining room.' },
			{ label: 'Menu', description: 'Seasonal dishes and prices.' },
			{ label: 'Contact', description: 'Opening hours and directions.' },
		] ) as SessionEntry & { data: object };
		renderConversation(
			loadedSession( [
				{ ...entry, data: { ...entry.data, multiSelect } } as SessionEntry,
				askUserAnswerEntry( 'answer', multiSelect ? 'Gallery, Menu' : 'Gallery' ),
			] )
		);
		expect( screen.getByRole( 'definition' ) ).toHaveTextContent(
			multiSelect ? 'Gallery, Menu' : 'Gallery'
		);
		expect( screen.queryByText( 'Contact' ) ).not.toBeInTheDocument();
		expect( screen.queryByRole( multiSelect ? 'checkbox' : 'radio' ) ).not.toBeInTheDocument();
	} );

	it( 'waits for confirmation before submitting multiple choices', () => {
		const onAnswerQuestion = vi.fn();
		renderConversation(
			loadedSession( [ multiSelectEntry( 'Which finish?', [ 'White', 'Speckle' ] ) ] ),
			{
				pendingQuestions: new Set( [ 'Which finish?' ] ),
				onAnswerQuestion,
			}
		);

		const continueButton = screen.getByRole( 'button', { name: 'Continue' } );
		expect( continueButton ).toBeDisabled();
		fireEvent.click( screen.getByRole( 'checkbox', { name: 'White' } ) );
		fireEvent.click( screen.getByRole( 'checkbox', { name: 'Speckle' } ) );
		expect( onAnswerQuestion ).not.toHaveBeenCalled();
		fireEvent.click( continueButton );
		expect( onAnswerQuestion ).toHaveBeenCalledWith( 'Which finish?', 'White, Speckle' );
	} );

	it( 'allows a reopened batch to retry a cached selection after submission fails', () => {
		const onAnswerQuestion = vi.fn();
		renderConversation(
			loadedSession( [ agentQuestionEntry( 'Page?', [ 'Gallery', 'Contact' ], 'q1', 'Gallery' ) ] ),
			{ pendingQuestions: new Set( [ 'Page?' ] ), onAnswerQuestion }
		);
		const gallery = screen.getByRole( 'radio', { name: 'Gallery' } );
		expect( gallery ).toBeChecked();
		fireEvent.click( gallery );
		expect( onAnswerQuestion ).toHaveBeenCalledWith( 'Page?', 'Gallery' );
	} );

	it( 'shows the saved answer when reopening history', () => {
		renderConversation(
			loadedSession( [
				agentQuestionEntry( 'Which finish?', [ 'White', 'Speckle' ], 'q1', 'Speckle' ),
			] )
		);

		expect( screen.getByText( 'Which finish?' ) ).toBeVisible();
		expect( screen.getByRole( 'definition' ) ).toHaveTextContent( 'Speckle' );
		expect( screen.queryByText( 'White' ) ).not.toBeInTheDocument();
		expect( screen.queryByRole( 'textbox' ) ).not.toBeInTheDocument();
	} );

	describe( 'free-form answers', () => {
		const question = 'Install Jetpack?';

		it( 'offers a separate action to write an answer without adding another radio choice', () => {
			const onChooseFreeForm = vi.fn();
			renderConversation(
				loadedSession( [ agentQuestionEntry( question, [ 'Yes', 'No' ], 'q1' ) ] ),
				{ pendingQuestions: new Set( [ question ] ), onChooseFreeForm }
			);
			expect( screen.getAllByRole( 'radio' ) ).toHaveLength( 2 );
			expect( screen.queryByRole( 'radio', { name: 'Something else' } ) ).not.toBeInTheDocument();
			expect( screen.queryByRole( 'textbox' ) ).not.toBeInTheDocument();
			fireEvent.click( screen.getByRole( 'button', { name: 'Write an answer' } ) );
			expect( onChooseFreeForm ).toHaveBeenCalledWith( question );
			expect( screen.getByRole( 'button', { name: 'Skip' } ) ).toBeVisible();
		} );

		it( 'allows a typed answer when the agent offers Something else', () => {
			const onChooseFreeForm = vi.fn();
			const onAnswerQuestion = vi.fn();
			renderConversation(
				loadedSession( [ agentQuestionEntry( question, [ 'Yes', 'Something else' ], 'q1' ) ] ),
				{ pendingQuestions: new Set( [ question ] ), onChooseFreeForm, onAnswerQuestion }
			);

			const choices = screen.getAllByRole( 'radio', { name: 'Something else' } );
			expect( choices ).toHaveLength( 1 );
			expect( screen.queryByRole( 'button', { name: 'Write an answer' } ) ).not.toBeInTheDocument();
			fireEvent.click( choices[ 0 ] );

			expect( onChooseFreeForm ).toHaveBeenCalledWith( question );
			expect( onAnswerQuestion ).not.toHaveBeenCalled();
		} );
	} );

	describe( 'typed answers', () => {
		it( 'pairs each typed answer with its own question without repeating picked options', () => {
			renderConversation(
				loadedSession( [
					agentQuestionEntry( 'Favorite color?', [ 'Blue', 'Green' ], 'q1' ),
					agentQuestionEntry( 'Favorite season?', [ 'Spring', 'Autumn' ], 'q2' ),
					askUserAnswerEntry( 'a1', 'Blue' ),
					askUserAnswerEntry( 'a2', 'monsoon' ),
				] )
			);

			expect( screen.getByText( 'monsoon' ) ).toBeInTheDocument();
			expect( screen.getAllByText( 'Blue' ) ).toHaveLength( 1 );
			expect( screen.queryByText( 'Green' ) ).not.toBeInTheDocument();
			expect( screen.queryByRole( 'radio' ) ).not.toBeInTheDocument();
		} );

		it( 'does not pass off the stop marker as something the user wrote', () => {
			renderConversation(
				loadedSession( [
					agentQuestionEntry( 'Favorite color?', [ 'Blue', 'Green' ], 'q1' ),
					askUserAnswerEntry( 'a1', STOPPED_WITHOUT_ANSWER ),
				] )
			);

			expect( screen.queryByText( STOPPED_WITHOUT_ANSWER ) ).not.toBeInTheDocument();
			expect( screen.getByText( 'Not answered' ) ).toBeVisible();
			expect( screen.queryByRole( 'radio' ) ).not.toBeInTheDocument();
		} );

		it( 'closes a question whose run ended before it was answered', () => {
			renderConversation(
				loadedSession( [ agentQuestionEntry( 'Favorite color?', [ 'Blue', 'Green' ], 'q1' ) ] )
			);

			expect( screen.getByRole( 'group', { name: 'Favorite color?' } ) ).toBeDisabled();
			expect( screen.getByText( 'Not answered' ) ).toBeVisible();
			expect( screen.queryByRole( 'radio' ) ).not.toBeInTheDocument();
		} );

		it( 'marks a skipped question as skipped', () => {
			renderConversation(
				loadedSession( [
					agentQuestionEntry( 'Favorite color?', [ 'Blue', 'Green' ], 'q1' ),
					askUserAnswerEntry( 'a1', SKIPPED_QUESTION ),
				] )
			);

			expect( screen.queryByText( SKIPPED_QUESTION ) ).not.toBeInTheDocument();
			expect( screen.getByText( 'Skipped' ) ).toBeVisible();
		} );

		it( 'closes unanswered questions in a batch instead of summarizing them as answers', () => {
			renderConversation(
				loadedSession( [
					agentQuestionEntry( 'Favorite color?', [ 'Blue', 'Green' ], 'q1' ),
					agentQuestionEntry( 'Favorite season?', [ 'Spring', 'Autumn' ], 'q2' ),
					askUserAnswerEntry( 'a1', 'Blue' ),
					askUserAnswerEntry( 'a2', STOPPED_WITHOUT_ANSWER ),
				] )
			);

			expect( screen.queryByText( STOPPED_WITHOUT_ANSWER ) ).not.toBeInTheDocument();
			expect( screen.getByRole( 'group', { name: 'Favorite season?' } ) ).toBeDisabled();
			expect( screen.getByText( 'Not answered' ) ).toBeVisible();
			expect( screen.queryByText( 'Spring' ) ).not.toBeInTheDocument();
			expect( screen.getByRole( 'radio', { name: 'Green' } ) ).not.toBeChecked();
		} );

		it( 'shows an answer typed into the composer for a multiple-choice question as given', () => {
			renderConversation(
				loadedSession( [
					multiSelectEntry( 'Which pages?', [ 'Blog', 'Contact', 'Shop' ] ),
					askUserAnswerEntry( 'a1', 'Contact, Shop, A landing page' ),
				] )
			);

			expect( screen.getByText( 'Contact, Shop, A landing page' ) ).toBeInTheDocument();
		} );
	} );
} );
