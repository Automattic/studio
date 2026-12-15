import { fireEvent, render as renderElement, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectorProvider } from '@/data/core';
import { watchComposerTextQuote } from '@/features/chats/composer-text-quote';
import { SAVE_IMAGE_ATTRIBUTE } from '@/features/chats/save-image';
import { createFakeConnector, type FakeConnector } from '@/test/fake-connector';
import { assistantTextEntry } from '@/test/session-entries';
import { AssistantText } from './session-view/conversation/message';
import { entriesToRenderItems } from './session-view/conversation/transcript-items';
import {
	CODE_TEXT_ATTRIBUTE,
	MESSAGE_TEXT_ATTRIBUTE,
	QUOTABLE_TEXT_ATTRIBUTE,
	useTextContextMenu,
} from './use-text-context-menu';
import type { ReactElement } from 'react';

function Harness() {
	useTextContextMenu();
	return (
		<div>
			<div
				data-testid="message"
				{ ...{
					[ MESSAGE_TEXT_ATTRIBUTE ]: 'The whole reply.',
					[ QUOTABLE_TEXT_ATTRIBUTE ]: true,
				} }
			>
				<p data-testid="message-paragraph">The whole reply.</p>
				<div { ...{ [ CODE_TEXT_ATTRIBUTE ]: 'const answer = 42;' } }>
					<pre data-testid="message-code">const answer = 42;</pre>
				</div>
			</div>
			<div data-testid="user-message" { ...{ [ MESSAGE_TEXT_ATTRIBUTE ]: 'My question.' } }>
				My question.
			</div>
			<pre data-testid="tool-output">wp plugin list</pre>
			<input data-testid="field" />
			<input data-testid="readonly-field" readOnly />
			<input data-testid="checkbox" type="checkbox" />
			<div data-testid="editable" contentEditable />
			<button data-testid="menu-item">Settings</button>
			<img
				data-testid="image"
				src="data:image/png;base64,AAAA"
				alt=""
				{ ...{ [ SAVE_IMAGE_ATTRIBUTE ]: 'screenshot.png' } }
			/>
			<img data-testid="site-icon" src="data:image/png;base64,AAAA" alt="" />
		</div>
	);
}

/** Stubs a selection that intersects only the given node. */
function selectWithin( selected: Node | null, text = 'whole' ) {
	vi.spyOn( window, 'getSelection' ).mockReturnValue( {
		isCollapsed: selected === null,
		rangeCount: selected === null ? 0 : 1,
		getRangeAt: () => ( { intersectsNode: ( node: Node ) => node === selected } ),
		toString: () => text,
	} as unknown as Selection );
}

describe( 'useTextContextMenu', () => {
	let connector: FakeConnector;
	const render = ( ui: ReactElement ) =>
		renderElement( <ConnectorProvider connector={ connector }>{ ui }</ConnectorProvider> );

	beforeEach( () => {
		vi.restoreAllMocks();
		connector = createFakeConnector();
		selectWithin( null );
	} );

	it( 'offers the whole message when right-clicking inside one', () => {
		const { getByTestId } = render( <Harness /> );

		fireEvent.contextMenu( getByTestId( 'message-paragraph' ) );

		expect( connector.showTextContextMenu ).toHaveBeenCalledWith( {
			selectionText: '',
			isEditable: false,
			messageText: 'The whole reply.',
		} );
	} );

	it( 'stays out of the way on non-text UI like menus and buttons', () => {
		const { getByTestId } = render( <Harness /> );

		fireEvent.contextMenu( getByTestId( 'menu-item' ) );

		expect( connector.showTextContextMenu ).not.toHaveBeenCalled();
	} );

	it( 'reports the code block and whole message when right-clicking rendered code', () => {
		const { getByTestId } = render( <Harness /> );

		fireEvent.contextMenu( getByTestId( 'message-code' ) );

		expect( connector.showTextContextMenu ).toHaveBeenCalledWith( {
			selectionText: '',
			isEditable: false,
			messageText: 'The whole reply.',
			codeText: 'const answer = 42;',
		} );
	} );

	it( 'ignores a selection left behind somewhere else in the app', () => {
		const { getByTestId } = render( <Harness /> );
		selectWithin( getByTestId( 'message-paragraph' ) );

		fireEvent.contextMenu( getByTestId( 'menu-item' ) );

		expect( connector.showTextContextMenu ).not.toHaveBeenCalled();
	} );

	it( 'offers Copy for a selection the pointer is inside, even outside a message', () => {
		const { getByTestId } = render( <Harness /> );
		const toolOutput = getByTestId( 'tool-output' );
		selectWithin( toolOutput, 'wp plugin list' );

		fireEvent.contextMenu( toolOutput );

		expect( connector.showTextContextMenu ).toHaveBeenCalledWith( {
			selectionText: 'wp plugin list',
			isEditable: false,
			messageText: undefined,
		} );
	} );

	it( 'only offers quoting for a selection inside an assistant message', () => {
		const { getByTestId } = render( <Harness /> );
		const messageParagraph = getByTestId( 'message-paragraph' );
		selectWithin( messageParagraph, 'The whole reply.' );

		fireEvent.contextMenu( messageParagraph );

		expect( connector.showTextContextMenu ).toHaveBeenCalledWith( {
			selectionText: 'The whole reply.',
			isEditable: false,
			messageText: 'The whole reply.',
			canQuoteSelection: true,
		} );
	} );

	it( 'does not offer quoting for a selection inside a user message', () => {
		const { getByTestId } = render( <Harness /> );
		const userMessage = getByTestId( 'user-message' );
		selectWithin( userMessage, 'My question.' );

		fireEvent.contextMenu( userMessage );

		expect( connector.showTextContextMenu ).toHaveBeenCalledWith( {
			selectionText: 'My question.',
			isEditable: false,
			messageText: 'My question.',
		} );
	} );

	it( 'reports an editable field so the host can offer Paste', () => {
		const { getByTestId } = render( <Harness /> );

		fireEvent.contextMenu( getByTestId( 'field' ) );

		expect( connector.showTextContextMenu ).toHaveBeenCalledWith( {
			selectionText: '',
			isEditable: true,
			messageText: undefined,
		} );
	} );

	it( 'reports a contenteditable region so the host can offer Paste', () => {
		const { getByTestId } = render( <Harness /> );

		fireEvent.contextMenu( getByTestId( 'editable' ) );

		expect( connector.showTextContextMenu ).toHaveBeenCalledWith( {
			selectionText: '',
			isEditable: true,
			messageText: undefined,
		} );
	} );

	it( 'reports selected text inside an editable field so the host can offer Copy', () => {
		const { getByTestId } = render( <Harness /> );
		const field = getByTestId( 'field' ) as HTMLInputElement;
		field.value = 'Copy this text';
		field.setSelectionRange( 5, 9 );

		fireEvent.contextMenu( field );

		expect( connector.showTextContextMenu ).toHaveBeenCalledWith( {
			selectionText: 'this',
			isEditable: true,
			messageText: undefined,
		} );
	} );

	it( 'allows Copy but not Paste for selected text in a read-only field', () => {
		const { getByTestId } = render( <Harness /> );
		const field = getByTestId( 'readonly-field' ) as HTMLInputElement;
		field.value = 'Read-only text';
		field.setSelectionRange( 0, 9 );

		fireEvent.contextMenu( field );

		expect( connector.showTextContextMenu ).toHaveBeenCalledWith( {
			selectionText: 'Read-only',
			isEditable: false,
			messageText: undefined,
		} );
	} );

	it( 'stays out of the way on non-text inputs', () => {
		const { getByTestId } = render( <Harness /> );

		fireEvent.contextMenu( getByTestId( 'checkbox' ) );

		expect( connector.showTextContextMenu ).not.toHaveBeenCalled();
	} );

	it( 'saves an image under its filename when Save Image As… is chosen', async () => {
		const click = vi.spyOn( HTMLAnchorElement.prototype, 'click' ).mockImplementation( () => {} );
		connector.showTextContextMenu.mockResolvedValueOnce( { action: 'save-image' } );
		const { getByTestId } = render( <Harness /> );

		fireEvent.contextMenu( getByTestId( 'image' ) );

		expect( connector.showTextContextMenu ).toHaveBeenCalledWith(
			expect.objectContaining( { canSaveImage: true } )
		);
		await waitFor( () => expect( click ).toHaveBeenCalledOnce() );
		const anchor = click.mock.contexts[ 0 ] as HTMLAnchorElement;
		expect( anchor.download ).toBe( 'screenshot.png' );
		expect( anchor.href ).toBe( 'data:image/png;base64,AAAA' );
	} );

	it( 'leaves images that are not marked savable alone', () => {
		const { getByTestId } = render( <Harness /> );

		fireEvent.contextMenu( getByTestId( 'site-icon' ) );

		expect( connector.showTextContextMenu ).not.toHaveBeenCalled();
	} );

	it( 'routes a native Quote action back to the composer', async () => {
		const quoteListener = vi.fn();
		const stopWatching = watchComposerTextQuote( quoteListener );
		connector.showTextContextMenu.mockResolvedValueOnce( {
			action: 'quote-selection',
			selectionText: 'The selected reply.',
		} );
		const { getByTestId } = render( <Harness /> );
		const messageParagraph = getByTestId( 'message-paragraph' );
		selectWithin( messageParagraph, 'The selected reply.' );

		fireEvent.contextMenu( messageParagraph );

		await waitFor( () => expect( quoteListener ).toHaveBeenCalledWith( 'The selected reply.' ) );
		stopWatching();
	} );

	it( 'quotes streaming text without referencing its temporary message ID', async () => {
		const entry = {
			...assistantTextEntry( 'Growing reply' ),
			id: 'temporary-id',
			streaming: true,
		};
		const item = entriesToRenderItems( [ entry ] )[ 0 ];
		if ( item.kind !== 'assistant-text' ) throw new Error( 'Expected assistant text' );
		const quoteListener = vi.fn();
		const stopWatching = watchComposerTextQuote( quoteListener );
		connector = createFakeConnector( {}, { capabilities: { messageReplies: true } } );
		connector.showTextContextMenu.mockResolvedValueOnce( {
			action: 'quote-selection',
			selectionText: 'Growing reply',
		} );
		const { getByText } = render(
			<div data-session-id="chat">
				<Harness />
				<AssistantText
					entryId={ item.entryId }
					text={ item.text }
					messageText={ item.messageText }
					streaming
				/>
			</div>
		);
		const message = getByText( 'Growing reply' );
		selectWithin( message, 'Growing reply' );
		fireEvent.contextMenu( message );
		await waitFor( () => expect( quoteListener ).toHaveBeenCalledWith( 'Growing reply' ) );
		stopWatching();
	} );
} );
