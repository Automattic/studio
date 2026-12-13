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
const request = 'WordPress Studio wants to delete the site “My Site”';
const details = [
	'Deletes its chats and any preview sites it has.',
	'Keeps its folder on disk: /sites/my-site',
];

function confirmationEntry(
	selectedLabel?: string,
	id = 'card',
	lines = details,
	title = heading
) {
	const entry = agentQuestionEntry(
		title,
		[ 'Approve', 'Decline' ],
		id,
		selectedLabel
	) as SessionEntry & { data: object };
	return { ...entry, data: { ...entry.data, confirmation: { details: lines } } } as SessionEntry;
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

	const card = screen.getByRole( 'group', { name: request } );
	for ( const line of details ) {
		expect( within( card ).getByText( line ) ).toBeVisible();
	}
	expect( within( card ).queryByRole( 'radio' ) ).not.toBeInTheDocument();
	expect( within( card ).queryByRole( 'button', { name: 'Skip' } ) ).not.toBeInTheDocument();
	expect( within( card ).queryByText( 'Which color?' ) ).not.toBeInTheDocument();
	expect( within( card ).getByRole( 'button', { name: 'Decline' } ) ).toBeVisible();

	const approve = within( card ).getByRole( 'button', { name: 'Approve once' } );
	fireEvent.click( approve );

	expect( onAnswerQuestion ).toHaveBeenCalledWith( heading, 'Approve' );
	expect( within( card ).getByRole( 'status' ) ).toHaveTextContent( 'Approved' );
	expect( within( card ).queryByRole( 'button' ) ).not.toBeInTheDocument();
} );

it.each( [
	'Replace the banner photo and remove the newsletter signup form',
	'Replace banner photo and remove newsletter signup form',
] )( 'shows “%s” once and sends the original heading when approving', ( title ) => {
	const lines = [ 'Replace the banner photo', 'Remove the newsletter signup form' ];
	const answer = vi.fn();
	renderInteractiveConversation(
		loadedSession( [ confirmationEntry( undefined, 'card', lines, title ) ] ),
		[ title ],
		answer
	);
	const label = 'WordPress Studio wants to ' + title.replace( 'Replace', 'replace' );
	const card = within( screen.getByRole( 'group', { name: label } ) );
	expect( card.getByText( label ) ).toBeVisible();
	for ( const line of lines ) {
		expect( card.queryByText( line ) ).not.toBeInTheDocument();
	}
	fireEvent.click( card.getByRole( 'button', { name: 'Approve once' } ) );
	expect( answer ).toHaveBeenCalledExactlyOnceWith( title, 'Approve' );
	expect( card.getByText( title ) ).toBeVisible();
	expect( card.queryByRole( 'list' ) ).not.toBeInTheDocument();
} );

it.each( [ 'Publish the homepage?', 'WordPress Studio wants to publish the homepage' ] )(
	'keeps an already phrased request “%s” intact',
	( title ) => {
		renderInteractiveConversation(
			loadedSession( [ confirmationEntry( undefined, 'card', [], title ) ] ),
			[ title ],
			vi.fn()
		);
		expect( screen.getByRole( 'group', { name: title } ) ).toBeVisible();
	}
);

it( 'keeps consequences when the rest of the details repeat the heading', () => {
	const title = 'Replace the banner photo and remove the newsletter signup form';
	const consequence = 'Existing subscribers will keep their subscriptions.';
	const lines = [ 'Replace the banner photo.', 'Remove the newsletter signup form.', consequence ];
	renderConversation( loadedSession( [ confirmationEntry( 'Decline', 'card', lines, title ) ] ) );
	const card = within( screen.getByRole( 'group', { name: title } ) );
	expect( card.getByText( consequence ) ).toBeVisible();
	expect( card.queryByRole( 'list' ) ).not.toBeInTheDocument();
} );

it( 'omits a repeated heading but preserves a different target and a partial match', () => {
	const lines = [ heading + '.', 'Delete the site “My Site Copy”', 'My Site' ];
	renderConversation( loadedSession( [ confirmationEntry( 'Approve', 'card', lines ) ] ) );
	const card = within( screen.getByRole( 'group', { name: heading } ) );
	expect( card.getAllByRole( 'listitem' ).map( ( item ) => item.textContent ) ).toEqual(
		lines.slice( 1 )
	);
} );

it( 'keeps a detail if the heading qualifies the action', () => {
	const title = 'Remove the banner and delete the pages except the homepage';
	const lines = [ 'Remove the banner', 'Delete the pages' ];
	renderConversation( loadedSession( [ confirmationEntry( 'Decline', 'card', lines, title ) ] ) );
	const card = within( screen.getByRole( 'group', { name: title } ) );
	expect( card.getAllByRole( 'listitem' ).map( ( item ) => item.textContent ) ).toEqual( lines );
} );

it( 'does not arm stale details while a newer request with the same heading is loading', () => {
	const { rerenderSession } = renderConversation( loadedSession( [ confirmationEntry() ] ), {
		pendingQuestions: new Set( [ heading ] ),
		questionRequestId: 'new-request',
		liveQuestions: [
			{
				question: heading,
				options: [ 'Approve', 'Decline' ].map( ( label ) => ( { label, description: '' } ) ),
				confirmation: { details: [ 'Also remove the site folder.' ] },
			},
		],
	} );
	expect( screen.queryByRole( 'button', { name: 'Approve once' } ) ).not.toBeInTheDocument();
	rerenderSession(
		loadedSession( [
			confirmationEntry( undefined, 'new-card', [ 'Also remove the site folder.' ] ),
		] )
	);
	expect( screen.getByRole( 'button', { name: 'Approve once' } ) ).toBeVisible();
} );

it( 'keeps an answered card read-only while a later card with the same heading waits', () => {
	renderInteractiveConversation(
		loadedSession( [ confirmationEntry( 'Approve' ), confirmationEntry( undefined, 'card-2' ) ] ),
		[ heading ],
		vi.fn()
	);

	const answered = screen.getByRole( 'group', { name: heading } );
	const waiting = screen.getByRole( 'group', { name: request } );
	expect( within( answered ).getByRole( 'status' ) ).toHaveTextContent( 'Approved' );
	expect( within( answered ).queryByRole( 'button' ) ).not.toBeInTheDocument();
	expect( within( waiting ).getByRole( 'button', { name: 'Approve once' } ) ).toBeVisible();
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
	expect( within( declined ).getByRole( 'status' ) ).toHaveTextContent( 'Declined' );
	expect( within( declined ).queryByRole( 'button' ) ).not.toBeInTheDocument();
	expect( within( answered ).getByText( 'Wait until I finish editing.' ) ).toBeVisible();
} );

it( 'declines in one step and records the decision without asking for feedback', () => {
	const answer = vi.fn();
	renderInteractiveConversation( loadedSession( [ confirmationEntry() ] ), [ heading ], answer );
	const card = within( screen.getByRole( 'group', { name: request } ) );
	const buttons = card.getAllByRole( 'button' );
	expect( buttons ).toHaveLength( 2 );
	expect( buttons[ 0 ] ).toHaveAccessibleName( 'Decline' );
	expect( buttons[ 1 ] ).toHaveAccessibleName( 'Approve once' );
	const decline = card.getByRole( 'button', { name: 'Decline' } );
	fireEvent.click( decline );
	expect( answer ).toHaveBeenCalledExactlyOnceWith( heading, 'Decline' );
	expect( card.getByRole( 'status' ) ).toHaveTextContent( 'Declined' );
	expect( card.queryByRole( 'button' ) ).not.toBeInTheDocument();
} );

it.each( [ 'MacIntel', 'Win32', 'Linux x86_64' ] )(
	'only approves with the platform shortcut inside the pending card on %s',
	( platform ) => {
		vi.spyOn( navigator, 'platform', 'get' ).mockReturnValue( platform );
		const answer = vi.fn();
		renderInteractiveConversation( loadedSession( [ confirmationEntry() ] ), [ heading ], answer );
		const approve = screen.getByRole( 'button', { name: 'Approve once' } );
		const decline = screen.getByRole( 'button', { name: 'Decline' } );
		const mac = platform === 'MacIntel';
		const shortcut = { key: 'Enter', metaKey: mac, ctrlKey: ! mac };
		expect( approve ).toHaveAttribute( 'aria-keyshortcuts', mac ? 'Meta+Enter' : 'Control+Enter' );
		expect( approve ).toHaveTextContent( mac ? '⌘↵' : 'Ctrl+↵' );
		expect( decline ).toHaveAttribute( 'aria-keyshortcuts', 'Escape' );
		expect( decline ).toHaveTextContent( 'Esc' );
		fireEvent.keyDown( document.body, shortcut );
		fireEvent.keyDown( document.body, { key: 'Escape' } );
		decline.focus();
		fireEvent.keyDown( decline, { ...shortcut, repeat: true } );
		fireEvent.keyDown( decline, { ...shortcut, shiftKey: true } );
		fireEvent.keyDown( decline, { ...shortcut, isComposing: true } );
		fireEvent.keyDown( decline, { ...shortcut, keyCode: 229 } );
		fireEvent.keyDown( decline, { key: 'Enter', metaKey: ! mac, ctrlKey: mac } );
		expect( answer ).not.toHaveBeenCalled();
		expect( fireEvent.keyDown( decline, shortcut ) ).toBe( false );
		expect( answer ).toHaveBeenCalledExactlyOnceWith( heading, 'Approve' );
		fireEvent.keyDown( screen.getByRole( 'group', { name: heading } ), { key: 'Escape' } );
		expect( answer ).toHaveBeenCalledOnce();
	}
);

it.each( [ 'Escape', 'Enter' ] )(
	'uses the checked permission only for keyboard approval (%s)',
	( key ) => {
		vi.spyOn( navigator, 'platform', 'get' ).mockReturnValue( 'MacIntel' );
		const onAnswerQuestion = vi.fn();
		const onApproveForChat = vi.fn();
		renderConversation( loadedSession( [ confirmationEntry() ] ), {
			pendingQuestions: new Set( [ heading ] ),
			onAnswerQuestion,
			onApproveForChat,
		} );
		const checkbox = screen.getByRole( 'checkbox' );
		checkbox.focus();
		fireEvent.click( checkbox );
		expect( checkbox ).toBeChecked();
		expect( checkbox ).not.toHaveAttribute( 'aria-keyshortcuts' );
		fireEvent.keyDown( checkbox, { key: 'Escape', isComposing: true } );
		fireEvent.keyDown( checkbox, { key: 'Escape', repeat: true } );
		fireEvent.keyDown( checkbox, { key: 'Escape', altKey: true } );
		fireEvent.keyDown( checkbox, { key: 'Enter' } );
		expect( onAnswerQuestion ).not.toHaveBeenCalled();
		expect( onApproveForChat ).not.toHaveBeenCalled();
		fireEvent.keyDown( checkbox, { key, metaKey: key === 'Enter' } );
		if ( key === 'Enter' ) {
			expect( onApproveForChat ).toHaveBeenCalledExactlyOnceWith( heading, 'Approve' );
			expect( onAnswerQuestion ).not.toHaveBeenCalled();
		} else {
			expect( onAnswerQuestion ).toHaveBeenCalledExactlyOnceWith( heading, 'Decline' );
			expect( onApproveForChat ).not.toHaveBeenCalled();
		}
	}
);

it( 'keeps the action visible without offering another decision while sending', () => {
	const onAnswerQuestion = vi.fn();
	renderConversation( loadedSession( [ confirmationEntry() ] ), {
		pendingQuestions: new Set( [ heading ] ),
		sendingAnswers: true,
		onAnswerQuestion,
	} );
	const card = within( screen.getByRole( 'group', { name: request } ) );
	fireEvent.keyDown( card.getByRole( 'button', { name: 'Approve once' } ), { key: 'Escape' } );
	expect( onAnswerQuestion ).not.toHaveBeenCalled();
	expect( card.getByRole( 'status' ) ).toHaveTextContent( 'Sending decision…' );
	expect( card.getByText( details[ 0 ] ) ).toBeVisible();
	expect( card.getByRole( 'button', { name: 'Decline' } ) ).toBeDisabled();
	expect( card.getByRole( 'button', { name: 'Approve once' } ) ).toBeDisabled();
} );

it( 'marks an unanswered confirmation as not approved and leaves it read-only', () => {
	renderConversation( loadedSession( [ confirmationEntry() ] ) );
	const card = within( screen.getByRole( 'group', { name: heading } ) );
	expect( card.getByText( 'Not approved' ) ).toBeVisible();
	expect( card.queryByRole( 'button' ) ).not.toBeInTheDocument();
} );
