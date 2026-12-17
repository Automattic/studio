import { fireEvent, screen, within } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import {
	loadedSession,
	renderConversation,
	renderInteractiveConversation,
} from '@/features/chats/session-view/conversation/test-render';
import { agentQuestionEntry, askUserAnswerEntry } from '@/test/session-entries';
import type { SessionEntry } from '@/data/core';

const heading = 'Delete the site “My Site”';
const details = [
	'Deletes its chats and any preview sites it has.',
	'Keeps its folder on disk: /sites/my-site',
];

function confirmationEntry( selectedLabel?: string, id = 'card' ) {
	const entry = agentQuestionEntry(
		heading,
		[ 'Approve', 'Decline' ],
		id,
		selectedLabel
	) as SessionEntry & { data: object };
	return { ...entry, data: { ...entry.data, confirmation: { details } } } as SessionEntry;
}

it( 'shows a waiting confirmation as a card of its own, whose buttons answer with their option', () => {
	const onAnswerQuestion = vi.fn();
	renderInteractiveConversation(
		loadedSession( [
			agentQuestionEntry( 'Which color?', [ 'Blue', 'Green' ], 'color' ),
			confirmationEntry(),
		] ),
		[ 'Which color?', heading ],
		onAnswerQuestion
	);

	const card = screen.getByRole( 'group', { name: heading } );
	for ( const line of details ) {
		expect( within( card ).getByText( line ) ).toBeVisible();
	}
	expect( within( card ).queryByRole( 'radio' ) ).not.toBeInTheDocument();
	expect( within( card ).queryByRole( 'button', { name: 'Skip' } ) ).not.toBeInTheDocument();
	expect( within( card ).queryByText( 'Which color?' ) ).not.toBeInTheDocument();
	expect( within( card ).getByRole( 'button', { name: 'Decline' } ) ).toBeVisible();

	const approve = within( card ).getByRole( 'button', { name: 'Approve' } );
	expect( approve ).toHaveAttribute( 'data-variant', 'destructive' );
	fireEvent.click( approve );

	expect( onAnswerQuestion ).toHaveBeenCalledWith( heading, 'Approve' );
	expect( within( card ).queryByRole( 'button' ) ).not.toBeInTheDocument();
	expect( card ).toHaveTextContent( 'Approve' );
} );

it( 'keeps an answered card read-only while a later card with the same heading waits', () => {
	renderInteractiveConversation(
		loadedSession( [ confirmationEntry( 'Approve' ), confirmationEntry( undefined, 'card-2' ) ] ),
		[ heading ],
		vi.fn()
	);

	const [ answered, waiting ] = screen.getAllByRole( 'group', { name: heading } );
	expect( within( answered ).queryByRole( 'button' ) ).not.toBeInTheDocument();
	expect( answered ).toHaveTextContent( 'Approve' );
	expect( within( waiting ).getByRole( 'button', { name: 'Approve' } ) ).toBeVisible();
} );

it( 'shows the answer of a card loaded from a saved session, also one the user wrote', () => {
	renderConversation(
		loadedSession( [
			confirmationEntry(),
			askUserAnswerEntry( 'answer', 'Decline' ),
			confirmationEntry( undefined, 'card-2' ),
			askUserAnswerEntry( 'reply', 'Wait until I finish editing.' ),
		] )
	);

	const [ declined, answered ] = screen.getAllByRole( 'group', { name: heading } );
	expect( within( declined ).getByText( details[ 1 ] ) ).toBeVisible();
	expect( within( declined ).queryByRole( 'button' ) ).not.toBeInTheDocument();
	expect( declined ).toHaveTextContent( 'Decline' );
	expect( within( answered ).getByText( 'Wait until I finish editing.' ) ).toBeVisible();
} );
