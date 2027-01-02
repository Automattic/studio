import { deferred } from '@/test/deferred';
import { undo } from '@codemirror/commands';
import { composerEditor, composerText, setComposerText } from '@/test/composer-input';
import { STUDIO_CHAT_MAX_IMAGE_BYTES } from '@studio/agent/protocol/chat-images';
import { getAiSkillCommands } from '@studio/agent/protocol/slash-commands';
import { Button } from '@studio/ds';
import { DEFAULT_PROVIDER_ID, getDefaultAiModel } from '@studio/providers';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { createRef, useState, type ComponentProps } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getVisibleToasts } from '@/data/app-messages';
import { SESSIONS_QUERY_KEY } from '@/data/queries/use-sessions';
import {
	changeAnnotation,
	getSiteAnnotations,
	pickAnnotation,
	removeAnnotations,
	stageAnnotations,
	subscribeAnnotationReview,
} from '@/features/annotations';
import { Composer, type ComposerHandle } from '@/features/composer';
import { aiSettings, createFakeConnector, makeSession, TEST_USER } from '@/test/fake-connector';
import { renderWithProviders } from '@/test/render';
import { clearComposerDrafts, getComposerDraft, saveComposerDraft } from './draft-store';
import { pendingComposerDraftSlot } from './pending-draft';
import { pendingComposerFilesSlot } from './pending-files';
import type { LoadedAiSession, SessionEntry } from '@/data/core';
import type { ComposerImageAttachment } from '@studio/agent/protocol/composer-attachments';
import type { StudioAssistantQuota } from '@studio/common/lib/studio-assistant-quota';

const DEFAULT_MODEL = getDefaultAiModel( DEFAULT_PROVIDER_ID );

type Props = Partial< ComponentProps< typeof Composer > > & { ref?: React.Ref< ComposerHandle > };

const SITE = 'composer-site';
const interrupt = vi.fn( async () => {} );

const ANTHROPIC_KEY = aiSettings( 'wpcom', [ 'wpcom', 'anthropic' ] );

const OUT_OF_CREDITS = {
	costCap: 100,
	costUsage: 0,
	studioCodeAiHasAccess: true,
	studioCodeAiAccess: 'granted',
	hasPaymentMethod: true,
	allowanceRemaining: 0,
	purchasedRemaining: 0,
} as StudioAssistantQuota;

async function setup( props: Props = {}, connector = createFakeConnector() ) {
	const onSend = vi.fn< NonNullable< Props[ 'onSend' ] > >( props.onSend ?? ( async () => {} ) );
	const ref = createRef< ComposerHandle >();
	const view = renderWithProviders(
		<Composer
			ref={ ref }
			busy={ false }
			model={ DEFAULT_MODEL }
			sessionId="test"
			onInterrupt={ interrupt }
			entries={ [] }
			{ ...props }
			onSend={ onSend }
		/>,
		{ connector }
	);
	const input = await screen.findByRole( 'combobox' );
	return { ...view, ref, input, onSend };
}

function skillEditor() {
	return composerEditor( screen.getByRole( 'combobox' ) );
}

const modelButton = () => screen.findByRole( 'button', { name: 'Model' } );

const upload = ( name: string ) =>
	fireEvent.change( screen.getByLabelText( 'Upload attachments' ), {
		target: { files: [ new File( [ `${ name } text` ], name, { type: 'text/plain' } ) ] },
	} );

function paste( target: Element ) {
	const event = new Event( 'paste', { bubbles: true, cancelable: true } );
	Object.defineProperty( event, 'clipboardData', {
		value: { files: [ new File( [ 'image-bytes' ], '', { type: 'image/png' } ) ], items: [] },
	} );
	fireEvent( target, event );
	return event;
}

function sessionContextEntry( provider: string ): SessionEntry {
	return {
		type: 'custom',
		id: 'session-context-1',
		parentId: null,
		timestamp: '2026-06-26T12:00:00.000Z',
		customType: 'studio.session_context',
		data: { provider, model: 'claude-sonnet-5-6' },
	} as SessionEntry;
}

async function chooseSkill() {
	fireEvent.click( screen.getByRole( 'button', { name: 'Add' } ) );
	expect( await screen.findAllByRole( 'listbox' ) ).toHaveLength( 1 );
	expect( screen.queryByRole( 'option', { name: 'Skills' } ) ).not.toBeInTheDocument();
	for ( const command of getAiSkillCommands() ) {
		expect(
			await screen.findByRole( 'option', {
				name: `${ command.displayName } ${ command.description }`,
			} )
		).toBeVisible();
	}
	fireEvent.click( screen.getByRole( 'option', { name: /^Visual Annotations / } ) );
}

function stageNote( comment: string, images: ComposerImageAttachment[] = [] ) {
	const id = pickAnnotation( SITE, { tag: 'h1', selector: 'h1', path: '/' } )!;
	changeAnnotation( SITE, id, { comment, images } );
	stageAnnotations( SITE );
	return id;
}

const image = ( id: string, size = 1 ): ComposerImageAttachment => ( {
	id,
	kind: 'image',
	name: `${ id }.png`,
	mimeType: 'image/png',
	size,
	dataBase64: 'eA==',
} );

const errorToasts = () =>
	getVisibleToasts()
		.filter( ( toast ) => toast.intent === 'error' )
		.map( ( toast ) => toast.title );

beforeEach( () => {
	clearComposerDrafts();
	const pendingFiles = pendingComposerFilesSlot.getSnapshot();
	if ( pendingFiles ) pendingComposerFilesSlot.clear( pendingFiles );
	const pendingDraft = pendingComposerDraftSlot.getSnapshot();
	if ( pendingDraft ) pendingComposerDraftSlot.clear( pendingDraft );
	removeAnnotations(
		SITE,
		getSiteAnnotations( SITE ).notes.map( ( note ) => note.id )
	);
	vi.clearAllMocks();
} );

describe( 'Chat composer', () => {
	it( 'preserves edits and new attachments while a send is accepted', async () => {
		let resolve!: () => void;
		const onSend = vi.fn(
			() =>
				new Promise< void >( ( accept ) => {
					resolve = accept;
				} )
		);
		const { input } = await setup( { onSend } );
		setComposerText( input, 'First message' );
		upload( 'first.txt' );
		await screen.findByRole( 'button', { name: 'Preview first.txt' } );
		fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
		await waitFor( () => expect( onSend ).toHaveBeenCalled() );
		expect( composerText( input ) ).toBe( '' );
		setComposerText( input, 'New draft' );
		upload( 'second.txt' );
		await screen.findByRole( 'button', { name: 'Preview second.txt' } );
		await act( async () => resolve() );
		expect( composerText( input ) ).toBe( 'New draft' );
		expect( screen.getByText( 'second.txt' ) ).toBeVisible();
		expect( screen.queryByText( 'first.txt' ) ).not.toBeInTheDocument();
		expect( getComposerDraft( 'test' ).text ).toBe( 'New draft' );
	} );

	it( 'keeps Stop available while the submitted draft waits for acknowledgement', async () => {
		let resolve!: () => void;
		const onSend = vi.fn(
			() =>
				new Promise< void >( ( accept ) => {
					resolve = accept;
				} )
		);
		const { input } = await setup( { busy: true, onSend } );
		setComposerText( input, 'Pending message' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Queue message' } ) );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Stop response' } ) );
		expect( interrupt ).toHaveBeenCalledOnce();
		await act( async () => resolve() );
	} );

	it( 'clears an accepted draft even after leaving the chat', async () => {
		let resolve!: () => void;
		const onSend = vi.fn(
			() =>
				new Promise< void >( ( accept ) => {
					resolve = accept;
				} )
		);
		const { input, unmount } = await setup( { onSend } );
		setComposerText( input, 'Send and leave' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
		await waitFor( () => expect( onSend ).toHaveBeenCalled() );
		unmount();
		await act( async () => resolve() );
		expect( getComposerDraft( 'test' ).text ).toBe( '' );
	} );

	it( 'briefly highlights the composer and preserves draft edits when a send fails', async () => {
		let rejectSend!: ( error: Error ) => void;
		const onSend = vi.fn(
			() =>
				new Promise< void >( ( _resolve, reject ) => {
					rejectSend = reject;
				} )
		);
		const { input } = await setup( { onSend } );
		setComposerText( input, 'First message' );
		upload( 'first.txt' );
		await screen.findByRole( 'button', { name: 'Preview first.txt' } );
		fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
		await waitFor( () => expect( onSend ).toHaveBeenCalled() );
		expect( input ).toBeEnabled();
		setComposerText( input, 'New draft written while waiting' );
		upload( 'second.txt' );
		await screen.findByRole( 'button', { name: 'Preview second.txt' } );
		await act( async () => rejectSend( new Error( 'Connection lost' ) ) );
		const send = screen.getByRole( 'button', { name: 'Send message' } );
		expect( send ).toHaveAttribute( 'data-variant', 'destructive' );
		expect( input.closest( '[data-slot="input-group"]' ) ).toHaveAttribute( 'data-submit-error' );
		expect( composerText( input ) ).toBe( 'New draft written while waiting' );
		expect( screen.getByText( 'first.txt' ) ).toBeVisible();
		expect( screen.getByText( 'second.txt' ) ).toBeVisible();
	} );

	it( 'takes a draft another screen hands it, on screen or shown next', async () => {
		const { input, unmount } = await setup();
		act( () => pendingComposerDraftSlot.set( { draftKey: 'other', text: '/create-skill ' } ) );
		expect( composerText( input ) ).toBe( '' );

		act( () => pendingComposerDraftSlot.set( { draftKey: 'test', text: '/create-skill ' } ) );
		expect( skillEditor().state.doc.toString() ).toBe( '/create-skill ' );
		expect( skillEditor().contentDOM ).toHaveFocus();
		expect( pendingComposerDraftSlot.getSnapshot() ).toBeNull();

		unmount();
		pendingComposerDraftSlot.set( { draftKey: 'site:one', text: '/create-skill Lookbook post' } );
		await setup( { draftKey: 'site:one' } );
		expect( screen.getByRole( 'button', { name: 'Create skill' } ) ).toBeVisible();
		expect( skillEditor().state.doc.toString() ).toBe( '/create-skill Lookbook post' );
	} );

	it( 'puts the cursor at the end of a handed-off draft with Windows line endings', async () => {
		const { input } = await setup();
		act( () => pendingComposerDraftSlot.set( { draftKey: 'test', text: 'First\r\nSecond' } ) );
		expect( composerText( input ) ).toBe( 'First\nSecond' );
		expect( composerEditor( input ).state.selection.main.head ).toBe( 'First\nSecond'.length );
	} );

	it( 'pastes files into the composer above the text without replacing the draft', async () => {
		const { input } = await setup();
		setComposerText( input, 'Keep this prompt' );
		const file = new File( [ 'pasted notes' ], 'pasted.txt', { type: 'text/plain' } );
		fireEvent.paste( input, {
			clipboardData: {
				items: [ { kind: 'file', type: 'text/plain', getAsFile: () => file } ],
				files: [ file ],
			},
		} );
		const attachment = await screen.findByRole( 'listitem', { name: /^pasted.txt,/ } );
		expect( input.closest( '[data-slot="input-group"]' ) ).toContainElement( attachment );
		expect( composerText( input ) ).toBe( 'Keep this prompt' );
	} );

	it( 'attaches a very large pasted text as a file instead of filling the draft', async () => {
		const { input } = await setup();
		setComposerText( input, 'Keep this prompt' );
		fireEvent.paste( input, {
			clipboardData: { getData: () => 'id,name\n'.repeat( 2000 ) },
		} );
		expect( await screen.findByRole( 'listitem', { name: /^pasted-text.txt,/ } ) ).toBeVisible();
		expect( composerText( input ) ).toBe( 'Keep this prompt' );
	} );

	it.each( [ 'button', 'slash' ] )(
		'opens the model picker through %s without sending or losing the draft',
		async ( source ) => {
			const { input, onSend } = await setup();
			await waitFor( () =>
				expect( screen.getByRole( 'button', { name: 'Model' } ) ).toBeEnabled()
			);
			setComposerText( input, source === 'slash' ? 'Keep this draft /mod' : 'Keep this draft' );
			if ( source === 'slash' ) {
				fireEvent.keyDown( input, { key: 'Enter' } );
			} else {
				fireEvent.click( screen.getByRole( 'button', { name: 'Add' } ) );
				await screen.findByRole( 'option', { name: 'Add models…' } );
				expect( screen.queryByRole( 'option', { name: /^Choose model/ } ) ).not.toBeInTheDocument();
				fireEvent.keyDown( document.activeElement!, { key: 'Escape' } );
				fireEvent.click( screen.getByRole( 'button', { name: 'Model' } ) );
			}
			await waitFor( () =>
				expect( screen.getByRole( 'button', { name: 'Model' } ) ).toHaveAttribute(
					'aria-expanded',
					'true'
				)
			);
			expect( composerText( input ) ).toBe(
				source === 'slash' ? 'Keep this draft ' : 'Keep this draft'
			);
			expect( onSend ).not.toHaveBeenCalled();
		}
	);

	it( 'restores the notice and queue after switching between composer trays', async () => {
		const { input, user } = await setup( {
			notice: { message: 'Connect a provider to continue.' },
			queue: <section aria-label="Queued messages">Update the heading</section>,
		} );
		const notice = screen.getByRole( 'alert' );
		const queue = screen.getByRole( 'region', { name: 'Queued messages' } );
		const model = await modelButton();

		await user.click( screen.getByRole( 'button', { name: 'Add' } ) );
		await waitFor( () => expect( input ).toHaveFocus() );
		expect( notice ).not.toBeVisible();
		expect( queue ).not.toBeVisible();

		await user.click( model );
		await waitFor( () =>
			expect( screen.getByRole( 'menu', { name: 'Choose a model' } ) ).toBeVisible()
		);
		expect( screen.queryByRole( 'listbox', { name: 'Commands' } ) ).not.toBeInTheDocument();
		expect( notice ).not.toBeVisible();
		expect( queue ).not.toBeVisible();

		await user.keyboard( '{Escape}' );
		await waitFor( () => expect( model ).toHaveFocus() );
		expect( notice ).toBeVisible();
		expect( queue ).toBeVisible();
	} );

	it( 'keeps Add files and skills but omits provider setup from Add and slash search for guests', async () => {
		const connector = createFakeConnector(
			{},
			{ capabilities: { guest: true, localMachine: false } }
		);
		const { input } = await setup( { environment: 'live' }, connector );
		fireEvent.click( screen.getByRole( 'button', { name: 'Add' } ) );
		expect( await screen.findByRole( 'option', { name: 'Add files' } ) ).toBeVisible();
		expect( screen.getByRole( 'option', { name: /^SEO audit/ } ) ).toBeVisible();
		expect( screen.queryByRole( 'option', { name: 'Add models…' } ) ).not.toBeInTheDocument();
		fireEvent.keyDown( input, { key: 'Escape' } );
		setComposerText( input, '/add' );
		expect( await screen.findByRole( 'option', { name: 'Add files' } ) ).toBeVisible();
		expect( screen.queryByRole( 'option', { name: 'Add models…' } ) ).not.toBeInTheDocument();
	} );

	it( 'opens provider settings from the add menu without changing or sending the draft', async () => {
		const { input, onSend, history } = await setup();
		setComposerText( input, 'Keep this draft' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Add' } ) );
		fireEvent.click( await screen.findByRole( 'option', { name: 'Add models…' } ) );
		await waitFor( () => expect( history.location.search ).toContain( 'settings=providers' ) );
		expect( composerText( input ) ).toBe( 'Keep this draft' );
		expect( onSend ).not.toHaveBeenCalled();
		await waitFor( () => expect( screen.queryByRole( 'listbox' ) ).not.toBeInTheDocument() );
	} );

	it( 'closes the add menu when focus moves outside the composer, as when Settings opens', async () => {
		await setup();
		fireEvent.click( screen.getByRole( 'button', { name: 'Add' } ) );
		const list = await screen.findByRole( 'listbox', { name: 'Commands' } );
		list.focus();
		const outside = document.body.appendChild( document.createElement( 'button' ) );
		act( () => outside.focus() );
		await waitFor( () => expect( screen.queryByRole( 'listbox' ) ).not.toBeInTheDocument() );
		outside.remove();
	} );

	it( 'emphasizes provider setup on submit without losing text, attachments, or focus', async () => {
		const { input, onSend } = await setup( {
			notice: { message: 'Connect a provider.', action: { label: 'Connect', onClick: vi.fn() } },
		} );
		const alert = screen.getByRole( 'alert' );
		expect( alert.parentElement ).toHaveAttribute( 'data-blocking' );
		expect( within( alert ).queryByRole( 'button', { name: 'Close' } ) ).not.toBeInTheDocument();
		expect( within( alert ).getByRole( 'button', { name: 'Connect' } ) ).toHaveAttribute(
			'data-variant',
			'destructive'
		);
		upload( 'notes.txt' );
		await screen.findByRole( 'button', { name: 'Preview notes.txt' } );
		const send = screen.getByRole( 'button', { name: 'Send message' } );
		expect( send ).toBeEnabled();
		expect( send ).toHaveAttribute( 'data-variant', 'accent' );
		expect( input.closest( '[data-slot="input-group"]' ) ).not.toHaveAttribute(
			'data-submit-error'
		);
		setComposerText( input, 'Keep this draft' );
		input.focus();
		fireEvent.keyDown( input, { key: 'Enter' } );
		fireEvent.click( send );
		expect( alert ).toHaveAttribute( 'data-feedback', 'shake' );
		expect( send ).toHaveAttribute( 'data-variant', 'destructive' );
		expect( input.closest( '[data-slot="input-group"]' ) ).toHaveAttribute( 'data-submit-error' );
		expect( input ).toHaveFocus();
		expect( composerText( input ) ).toBe( 'Keep this draft' );
		expect( screen.getByText( 'notes.txt' ) ).toBeVisible();
		expect( onSend ).not.toHaveBeenCalled();
		await waitFor( () => expect( send ).toHaveAttribute( 'data-variant', 'accent' ), {
			timeout: 2000,
		} );
		expect( input.closest( '[data-slot="input-group"]' ) ).not.toHaveAttribute(
			'data-submit-error'
		);
		expect( alert ).toBeVisible();
	} );

	it( 'clears provider feedback after setup and sends only on a new attempt', async () => {
		const onSend = vi.fn( async () => {} );
		function ConnectedComposer() {
			const [ connected, setConnected ] = useState( false );
			return (
				<Composer
					busy={ false }
					model={ DEFAULT_MODEL }
					sessionId="connect-test"
					onSend={ onSend }
					onInterrupt={ interrupt }
					notice={
						connected
							? undefined
							: {
									message: 'Connect a provider.',
									action: { label: 'Connect', onClick: () => setConnected( true ) },
							  }
					}
				/>
			);
		}
		renderWithProviders( <ConnectedComposer /> );
		const input = await screen.findByRole( 'combobox', { name: 'Message WordPress Studio' } );
		setComposerText( input, 'Build a homepage' );
		fireEvent.keyDown( input, { key: 'Enter' } );
		fireEvent.click( screen.getByRole( 'button', { name: 'Connect' } ) );
		expect( screen.queryByText( 'Connect a provider.' ) ).not.toBeInTheDocument();
		expect( composerText( input ) ).toBe( 'Build a homepage' );
		expect( onSend ).not.toHaveBeenCalled();
		fireEvent.keyDown( input, { key: 'Enter' } );
		await waitFor( () =>
			expect( onSend ).toHaveBeenCalledExactlyOnceWith( 'Build a homepage', {
				files: [],
				images: [],
			} )
		);
	} );

	it.each( [ 'Starting Local example', 'Stopping Local example' ] )(
		'keeps the "%s" placeholder clickable and hides its shimmer when typing',
		async ( label ) => {
			const { input } = await setup( { placeholder: label, placeholderBusy: true } );
			expect( input ).toHaveAttribute( 'aria-placeholder', label );
			expect( input ).toBeEnabled();
			expect( screen.getByText( label ) ).toBeInTheDocument();
			input.focus();
			expect( input ).toHaveFocus();
			setComposerText( input, 'Build a homepage' );
			expect( composerText( input ) ).toBe( 'Build a homepage' );
			expect( screen.queryByText( label ) ).not.toBeInTheDocument();
		}
	);

	it( 'keeps skill arguments out of the chat picker', async () => {
		const summary = makeSession( {
			id: 'feedback-chat',
			title: 'Feedback on homepage',
			ownerSiteId: SITE,
		} );
		const { input } = await setup(
			{ ownerSiteId: SITE },
			createFakeConnector( { sessions: [ { summary, entries: [] } ] } )
		);
		setComposerText( input, '$feedback' );
		await screen.findByRole( 'group', { name: 'Skills' } );
		fireEvent.keyDown( input, { key: 'Enter' } );
		expect( composerText( input ) ).toBe( '/feedback ' );
		expect( screen.queryByRole( 'listbox' ) ).not.toBeInTheDocument();
		setComposerText( input, '/feedback on' );
		expect( screen.queryByRole( 'listbox' ) ).not.toBeInTheDocument();
		setComposerText( input, '/feedback on @home' );
		expect( await screen.findByRole( 'group', { name: 'Chats' } ) ).toBeVisible();
	} );
	it( 'omits chat references when the server lacks support', async () => {
		const summary = makeSession( { id: 'old', title: 'Colors', ownerSiteId: SITE } );
		const connector = createFakeConnector( { sessions: [ { summary, entries: [] } ] } );
		connector.capabilities.chatMentions = false;
		const { input } = await setup( { ownerSiteId: SITE }, connector );
		setComposerText( input, '/' );
		await screen.findByRole( 'group', { name: 'Skills' } );
		expect( screen.queryByRole( 'group', { name: 'Chats' } ) ).not.toBeInTheDocument();
		setComposerText( input, '@' );
		expect( screen.queryByRole( 'listbox' ) ).not.toBeInTheDocument();
	} );
	it.each( [ '@', '/' ] )(
		'mentions another chat on this site with %s without sending',
		async ( trigger ) => {
			const sessions = [ 'test', 'another', 'old', 'elsewhere' ].map( ( id ) => ( {
				summary: makeSession( {
					id,
					title: 'Homepage colors',
					ownerSiteId: id === 'elsewhere' ? 'other' : SITE,
					archived: id === 'old',
				} ),
				entries: [],
			} ) );
			const { input, onSend } = await setup(
				{ ownerSiteId: SITE },
				createFakeConnector( { sessions } )
			);
			setComposerText( input, 'me@example.com' );
			expect( screen.queryByRole( 'group', { name: 'Chats' } ) ).not.toBeInTheDocument();
			setComposerText( input, 'Use /' );
			const list = await screen.findByRole( 'listbox' );
			expect( await within( list ).findByText( 'Chats' ) ).toBeVisible();
			expect( within( list ).getByText( 'Skills' ) ).toBeVisible();
			expect( within( list ).getAllByRole( 'group' ) ).toHaveLength( 3 );
			setComposerText( input, 'Use ' + trigger + 'homePage co' );
			const group = await screen.findByRole( 'group', { name: 'Chats' } );
			expect( screen.queryByText( 'Chats' ) ).not.toBeInTheDocument();
			expect( within( group ).getAllByText( 'Homepage colors' ) ).toHaveLength( 1 );
			fireEvent.keyDown( input, { key: 'Enter' } );
			expect( composerText( input ) ).toBe( 'Use @[Homepage colors](chat:another) ' );
			expect( await screen.findByRole( 'button', { name: 'Homepage colors' } ) ).toBeVisible();
			expect( onSend ).not.toHaveBeenCalled();
			act( () => {
				undo( composerEditor( input ) );
			} );
			expect( composerText( input ) ).toBe( 'Use ' + trigger + 'homePage co' );
		}
	);
	it( 'opens only skills with $ and inserts the selected skill without losing undo history', async () => {
		const { input, onSend } = await setup();
		setComposerText( input, 'Please $' );
		expect( await screen.findByRole( 'group', { name: 'Skills' } ) ).toBeVisible();
		expect( screen.queryByRole( 'group', { name: 'Commands' } ) ).not.toBeInTheDocument();
		expect( screen.queryByText( 'Skills' ) ).not.toBeInTheDocument();
		setComposerText( input, 'Please $SEO' );
		fireEvent.keyDown( input, { key: 'Enter' } );
		expect( skillEditor().state.doc.toString() ).toBe( 'Please /rank-me-up ' );
		act( () => {
			undo( composerEditor( input ) );
		} );
		expect( composerText( input ) ).toBe( 'Please $SEO' );
		act( () => {
			undo( composerEditor( input ) );
		} );
		expect( composerText( input ) ).toBe( '' );
		expect( onSend ).not.toHaveBeenCalled();
	} );

	it( 'keeps a selected skill atomic when its trailing space is removed', async () => {
		const { input, onSend } = await setup();
		setComposerText( input, '$seo' );
		fireEvent.keyDown( input, { key: 'Enter' } );
		const editor = skillEditor();
		fireEvent.keyDown( editor.contentDOM, { key: 'Backspace' } );
		expect( editor.state.doc.toString() ).toBe( '/rank-me-up' );
		expect( screen.getByRole( 'button', { name: 'SEO audit' } ) ).toBeVisible();
		expect( screen.queryByRole( 'listbox' ) ).not.toBeInTheDocument();
		fireEvent.keyDown( editor.contentDOM, { key: 'Backspace' } );
		expect( editor.state.doc.toString() ).toBe( '' );
		expect( onSend ).not.toHaveBeenCalled();
	} );

	it( 'removes the label when an edit extends the skill name', async () => {
		const { input } = await setup();
		setComposerText( input, '/feedback ' );
		fireEvent.keyDown( input, { key: 'Backspace' } );
		const editor = composerEditor( input );
		act( () => editor.dispatch( editor.state.replaceSelection( 'xyz' ) ) );
		expect( screen.queryByRole( 'button', { name: 'Send feedback' } ) ).not.toBeInTheDocument();
		expect( composerText( input ) ).toBe( '/feedbackxyz' );
	} );

	it( 'sends typed skill labels as their original names alongside ordinary text', async () => {
		const { input, onSend } = await setup();
		const text = 'Review /rank-me-up and /feedback with folder/feedback and /unknown.';
		setComposerText( input, text );
		expect( screen.getByRole( 'button', { name: 'SEO audit' } ) ).toBeVisible();
		expect( screen.getAllByRole( 'button', { name: 'Send feedback' } ) ).toHaveLength( 1 );
		fireEvent.keyDown( skillEditor().contentDOM, { key: 'Enter' } );
		await waitFor( () => expect( onSend ).toHaveBeenCalledWith( text, expect.anything() ) );
	} );

	it.each( [ 'menu', 'slash' ] )( 'inserts a skill using %s without sending', async ( source ) => {
		const { input, onSend } = await setup();
		setComposerText( input, 'Please /ann' );
		if ( source === 'menu' ) {
			await chooseSkill();
		} else {
			fireEvent.keyDown( input, { key: 'Enter' } );
		}
		expect( skillEditor().state.doc.toString() ).toBe( 'Please /annotate ' );
		await waitFor( () => expect( skillEditor().contentDOM ).toHaveFocus() );
		expect( skillEditor().state.selection.main.head ).toBe( 'Please /annotate '.length );
		expect( onSend ).not.toHaveBeenCalled();
		await waitFor( () => expect( screen.queryByRole( 'listbox' ) ).not.toBeInTheDocument() );
	} );

	it( 'names the command of a skill found by typing it', async () => {
		const { input } = await setup();
		setComposerText( input, '/need' );
		expect( await screen.findByRole( 'option', { name: /^Performance audit/ } ) ).toHaveTextContent(
			'/need-for-speed'
		);
	} );

	it( 'shows the authored description of a built-in skill', async () => {
		const { input } = await setup();
		setComposerText( input, '/feedback ' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Send feedback' } ) );
		expect(
			await screen.findByRole( 'dialog', { name: 'Send feedback' } )
		).toHaveAccessibleDescription( /Use this when the user invokes \/feedback/ );
	} );

	describe( "the site's own skills", () => {
		const siteSkills = ( connector = createFakeConnector() ) => {
			connector.getSiteAgentFiles.mockResolvedValue( [
				{
					id: 'lookbook-post',
					displayName: 'Lookbook post',
					description: 'Lay out a seasonal lookbook post.',
					installed: true,
					enabled: true,
				},
				{
					id: 'client-handoff',
					displayName: 'Client handoff',
					description: 'Write the handoff notes.',
					installed: true,
					enabled: false,
				},
				{
					id: 'size-guide',
					displayName: 'Size guide',
					description: '',
					installed: true,
					enabled: true,
				},
				{
					id: 'brand-voice',
					displayName: 'Brand voice',
					description: 'Write in the house voice.',
					installed: true,
					enabled: true,
					globalSource: 'studio',
				},
				{
					id: 'taxonomist',
					displayName: 'Taxonomist',
					description: 'A site skill with a reserved name.',
					installed: true,
					enabled: true,
				},
				{
					id: 'wp-rest-api',
					displayName: 'REST API',
					description: 'Routes, endpoints, schema, and authentication',
					installed: true,
					enabled: true,
				},
			] );
			return connector;
		};

		it( 'lists the ones agents can load ahead of the built-in skills, and inserts one', async () => {
			const { input, onSend } = await setup( { ownerSiteId: SITE }, siteSkills() );
			setComposerText( input, '/' );
			const own = await screen.findByRole( 'option', { name: /^Lookbook post / } );
			const options = screen.getAllByRole( 'option' );
			expect( options.indexOf( own ) ).toBeLessThan(
				options.indexOf( screen.getByRole( 'option', { name: /^Taxonomist / } ) )
			);
			expect( screen.queryByRole( 'option', { name: /^Client handoff/ } ) ).not.toBeInTheDocument();
			expect( screen.queryByRole( 'option', { name: /^Size guide/ } ) ).not.toBeInTheDocument();
			expect( screen.getAllByRole( 'option', { name: /^Taxonomist / } ) ).toHaveLength( 1 );
			// The WordPress skills Studio copied into the site guide agents; nobody types them.
			expect( screen.queryByRole( 'option', { name: /^REST API/ } ) ).not.toBeInTheDocument();
			// The menu does not say where a skill is kept: here it makes no difference.
			expect( screen.getByRole( 'option', { name: /^Brand voice / } ) ).not.toHaveTextContent(
				'All sites'
			);

			fireEvent.click( own );
			expect( screen.getByRole( 'button', { name: 'Lookbook post' } ) ).toBeVisible();
			expect( skillEditor().state.doc.toString() ).toBe( '/lookbook-post ' );
			expect( onSend ).not.toHaveBeenCalled();
		} );

		it( 'shows the full description of a custom skill in a restored draft', async () => {
			saveComposerDraft( 'test', { text: '/lookbook-post please', attachments: [] } );
			const { onSend } = await setup( { ownerSiteId: SITE }, siteSkills() );
			const label = await screen.findByRole( 'button', { name: 'Lookbook post' } );
			fireEvent.click( label );
			const details = await screen.findByRole( 'dialog', { name: 'Lookbook post' } );
			expect( details ).toHaveAccessibleDescription( 'Lay out a seasonal lookbook post.' );
			expect( onSend ).not.toHaveBeenCalled();
		} );

		it( 'lists only the skills for all sites in a chat on the live site', async () => {
			const connector = siteSkills();
			connector.getGlobalSkills.mockResolvedValue( [
				{
					id: 'brand-voice',
					displayName: 'Brand voice',
					description: 'Write in the house voice.',
					enabled: true,
					source: 'studio',
					directory: '/skills/brand-voice',
				},
				{
					id: 'changelog',
					displayName: 'Changelog',
					description: 'Write a changelog entry.',
					enabled: false,
					source: 'agents',
					directory: '/agents/changelog',
				},
			] );
			const { input } = await setup( { ownerSiteId: SITE, environment: 'live' }, connector );
			setComposerText( input, '/' );
			expect( await screen.findByRole( 'option', { name: /^Brand voice / } ) ).toBeVisible();
			expect( screen.queryByRole( 'option', { name: /^Changelog/ } ) ).not.toBeInTheDocument();
			expect( screen.queryByRole( 'option', { name: /^Lookbook post/ } ) ).not.toBeInTheDocument();
			expect( connector.getSiteAgentFiles ).not.toHaveBeenCalled();
		} );
	} );

	it.each( [
		{ text: '', start: 0, end: 0, expected: '/annotate ' },
		{ text: 'Please review', start: 7, end: 7, expected: 'Please /annotate review' },
		{ text: 'Please /ann review', start: 11, end: 11, expected: 'Please /annotate review' },
		{ text: 'Please replace this', start: 7, end: 14, expected: 'Please /annotate this' },
	] )(
		'preserves the draft when inserting into "$text"',
		async ( { text, start, end, expected } ) => {
			const { input, onSend } = await setup();
			setComposerText( input, text );
			act( () => skillEditor().dispatch( { selection: { anchor: start, head: end } } ) );
			await chooseSkill();
			expect( skillEditor().state.doc.toString() ).toBe( expected );
			expect( skillEditor().state.selection.main.head ).toBe(
				expected.indexOf( '/annotate ' ) + '/annotate '.length
			);
			expect( onSend ).not.toHaveBeenCalled();
		}
	);

	it( 'uses the same picker for slash typing and supports dismissal and menu navigation', async () => {
		const { input } = await setup();
		setComposerText( input, '/ann' );
		await screen.findByRole( 'listbox' );
		expect( screen.getByRole( 'group', { name: 'Skills' } ) ).toBeVisible();
		expect( screen.queryByText( 'Skills' ) ).not.toBeInTheDocument();
		expect( screen.queryByRole( 'group', { name: 'Commands' } ) ).not.toBeInTheDocument();
		fireEvent.keyDown( input, { key: 'Escape' } );
		await waitFor( () => expect( screen.queryByRole( 'listbox' ) ).not.toBeInTheDocument() );
		fireEvent.click( screen.getByRole( 'button', { name: 'Add' } ) );
		const picker = await screen.findByRole( 'listbox' );
		expect( within( picker ).getAllByRole( 'group' ) ).toHaveLength( 2 );
		expect( within( picker ).getByText( 'Skills' ) ).toBeVisible();
		const files = screen.getByRole( 'option', { name: 'Add files' } );
		fireEvent.keyDown( picker, { key: 'Home' } );
		expect( files ).toHaveAttribute( 'aria-selected', 'true' );
	} );

	it( 'filters the Add tray from the keyboard and inserts a skill into the existing draft', async () => {
		const { input, user, onSend } = await setup();
		setComposerText( input, 'Keep this draft' );
		const add = screen.getByRole( 'button', { name: 'Add' } );
		await user.click( add );
		await waitFor( () => expect( input ).toHaveFocus() );
		expect( composerText( input ) ).toBe( 'Keep this draft' );
		expect( screen.queryByRole( 'combobox', { name: 'Search commands' } ) ).not.toBeInTheDocument();

		await user.keyboard( 'zzzz' );
		await waitFor( () => expect( screen.queryByRole( 'listbox' ) ).not.toBeInTheDocument() );
		expect( composerText( input ) ).toBe( 'Keep this draft zzzz' );
		await user.keyboard( '{Backspace}{Backspace}{Backspace}{Backspace}' );
		expect( await screen.findByRole( 'listbox' ) ).toBeVisible();
		await user.keyboard( 'zzzz' );
		await waitFor( () => expect( screen.queryByRole( 'listbox' ) ).not.toBeInTheDocument() );
		await user.keyboard( '{Escape}' );
		await waitFor( () => expect( screen.queryByRole( 'listbox' ) ).not.toBeInTheDocument() );
		expect( composerText( input ) ).toBe( 'Keep this draft' );

		await user.click( add );
		await waitFor( () => expect( input ).toHaveFocus() );
		expect( composerText( input ) ).toBe( 'Keep this draft' );
		await user.keyboard( 'taxonomist' );
		const result = screen.getByRole( 'option', { name: /^Taxonomist/ } );
		expect( screen.getAllByRole( 'option' ) ).toEqual( [ result ] );
		expect( result ).toHaveAttribute( 'aria-selected', 'true' );
		await user.keyboard( '{Enter}' );
		await waitFor( () => expect( screen.queryByRole( 'listbox' ) ).not.toBeInTheDocument() );
		expect( composerText( input ) ).toBe( 'Keep this draft /taxonomist ' );
		expect( onSend ).not.toHaveBeenCalled();
		act( () => {
			undo( composerEditor( input ) );
		} );
		expect( composerText( input ) ).toBe( 'Keep this draft' );
	} );

	it( 'reopens autocomplete when the same slash fragment is typed again', async () => {
		const { input, onSend } = await setup();
		setComposerText( input, 'Please /ann' );
		await chooseSkill();
		const editor = skillEditor();
		act( () =>
			editor.dispatch( {
				changes: { from: 0, to: editor.state.doc.length, insert: 'Please /ann' },
				selection: { anchor: 'Please /ann'.length },
			} )
		);
		expect( await screen.findByRole( 'listbox' ) ).toBeVisible();
		fireEvent.keyDown( editor.contentDOM, { key: 'Enter' } );
		expect( skillEditor().state.doc.toString() ).toBe( 'Please /annotate ' );
		expect( onSend ).not.toHaveBeenCalled();
	} );

	it.each( [ 'menu', 'slash' ] )(
		'opens the multiple-file picker from %s and attaches the selected file',
		async ( source ) => {
			const { input, onSend } = await setup();
			const fileInput = screen.getByLabelText( 'Upload attachments' ) as HTMLInputElement;
			const picker = vi.spyOn( fileInput, 'click' );
			if ( source === 'slash' ) {
				setComposerText( input, '/add' );
				await screen.findByRole( 'option', { name: 'Add files' } );
				fireEvent.keyDown( input, { key: 'Enter' } );
			} else {
				fireEvent.click( screen.getByRole( 'button', { name: 'Add' } ) );
				fireEvent.click( await screen.findByRole( 'option', { name: 'Add files' } ) );
			}
			await waitFor( () => expect( picker ).toHaveBeenCalledOnce() );
			expect( composerText( input ) ).toBe( '' );
			expect( onSend ).not.toHaveBeenCalled();
			expect( fileInput.multiple ).toBe( true );
			fireEvent.change( fileInput, {
				target: { files: [ new File( [ 'Notes' ], 'notes.txt', { type: 'text/plain' } ) ] },
			} );
			expect( await screen.findByRole( 'button', { name: 'Preview notes.txt' } ) ).toBeVisible();
			fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
			await waitFor( () =>
				expect( onSend ).toHaveBeenCalledWith(
					'Please review the attached files.',
					expect.objectContaining( { files: [ expect.objectContaining( { name: 'notes.txt' } ) ] } )
				)
			);
		}
	);

	it( 'keeps Enter submission, Shift+Enter and IME composition behavior', async () => {
		const { input, onSend } = await setup();
		setComposerText( input, 'Hello' );
		fireEvent.keyDown( input, { key: 'Enter', shiftKey: true } );
		fireEvent.keyDown( input, { key: 'Enter', isComposing: true } );
		expect( onSend ).not.toHaveBeenCalled();
		fireEvent.keyDown( input, { key: 'Enter' } );
		await waitFor( () => expect( onSend ).toHaveBeenCalledOnce() );
		await waitFor( () => expect( composerText( input ) ).toBe( '' ) );
	} );

	it( 'swaps Stop for the send arrow while drafting and restores it after queuing', async () => {
		const { input, onSend } = await setup( { busy: true } );
		expect( screen.getByRole( 'button', { name: 'Stop response' } ) ).toBeEnabled();
		expect( screen.queryByRole( 'button', { name: 'Queue message' } ) ).not.toBeInTheDocument();
		setComposerText( input, 'Follow up' );
		expect( screen.queryByRole( 'button', { name: 'Stop response' } ) ).not.toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'button', { name: 'Queue message' } ) );
		await waitFor( () => expect( onSend ).toHaveBeenCalledOnce() );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Stop response' } ) );
		expect( interrupt ).toHaveBeenCalledOnce();
	} );

	it( 'queues modified Enter when steering is unavailable', async () => {
		vi.spyOn( navigator, 'platform', 'get' ).mockReturnValue( 'MacIntel' );
		const { input, onSend } = await setup( { busy: true } );
		setComposerText( input, 'Wait for the current task' );
		fireEvent.keyDown( input, { key: 'Enter', metaKey: true } );
		await waitFor( () => expect( onSend ).toHaveBeenCalledOnce() );
		expect( onSend ).toHaveBeenCalledWith( 'Wait for the current task', {
			images: [],
			files: [],
		} );
	} );

	it.each( [ 'steer', 'queue' ] as const )(
		'uses the alternate action on Command-click with %s as the default',
		async ( followUpBehavior ) => {
			vi.spyOn( navigator, 'platform', 'get' ).mockReturnValue( 'MacIntel' );
			const { input, onSend } = await setup( {
				busy: true,
				steeringAvailable: true,
				followUpBehavior,
			} );
			setComposerText( input, 'Adjust the heading' );
			const steerFirst = followUpBehavior === 'steer';
			const defaultLabel = steerFirst ? 'Steer message' : 'Queue message';
			const button = screen.getByRole( 'button', { name: defaultLabel } );
			const holdCommand = () => fireEvent.keyDown( input, { key: 'Meta', metaKey: true } );
			holdCommand();
			expect( button ).toHaveAccessibleName( steerFirst ? 'Queue message' : 'Steer message' );
			expect( button ).toHaveAttribute( 'aria-keyshortcuts', 'Meta+Enter' );
			fireEvent.keyUp( input, { key: 'Meta' } );
			expect( button ).toHaveAccessibleName( defaultLabel );
			expect( button ).toHaveAttribute( 'aria-keyshortcuts', 'Enter' );
			holdCommand();
			fireEvent.click( button, { metaKey: true } );
			expect( onSend ).toHaveBeenCalledExactlyOnceWith( 'Adjust the heading', {
				images: [],
				files: [],
				...( steerFirst ? {} : { delivery: 'steer' } ),
			} );
		}
	);

	it( 'keeps force stop available with an empty input', async () => {
		const { input, onSend } = await setup( { busy: true, isInterrupting: true } );
		setComposerText( input, '   ' );
		const stop = screen.getByRole( 'button', { name: 'Force stop' } );
		expect( stop ).toBeEnabled();
		expect( stop ).toHaveAttribute( 'type', 'button' );
		fireEvent.click( stop );
		expect( interrupt ).toHaveBeenCalledOnce();
		expect( onSend ).not.toHaveBeenCalled();
	} );

	it( 'uses one send arrow for steering and keeps Escape available without losing the draft', async () => {
		const { input, onSend } = await setup( {
			busy: true,
			steeringAvailable: true,
			followUpBehavior: 'steer',
		} );
		setComposerText( input, 'Use this now' );
		expect(
			screen.queryByRole( 'button', { name: /^(Stop response|Queue|Queue message|Steer)$/ } )
		).not.toBeInTheDocument();
		fireEvent.keyDown( input, { key: 'Escape' } );
		expect( interrupt ).toHaveBeenCalledOnce();
		expect( composerText( input ) ).toBe( 'Use this now' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Steer message' } ) );
		expect( onSend ).toHaveBeenCalledWith(
			'Use this now',
			expect.objectContaining( { delivery: 'steer' } )
		);
	} );
} );

describe( 'Composer parity', () => {
	it( 'omits unavailable annotations from Add and slash search', async () => {
		const { input, user } = await setup( { onAnnotate: vi.fn(), annotationDisabled: true } );
		await user.click( screen.getByRole( 'button', { name: 'Add' } ) );
		expect( await screen.findByRole( 'option', { name: 'Add files' } ) ).toBeVisible();
		expect( screen.queryByRole( 'option', { name: 'Annotate' } ) ).not.toBeInTheDocument();
		await user.keyboard( '{Escape}' );
		setComposerText( input, '/annotate' );
		expect( screen.queryByRole( 'listbox' ) ).not.toBeInTheDocument();
	} );

	it( 'omits local site controls when the chat targets the live site', async () => {
		const onStartSite = vi.fn();
		const onStopSite = vi.fn();
		await setup( { environment: 'live', onStartSite, onStopSite } );
		fireEvent.click( screen.getByRole( 'button', { name: 'Add' } ) );
		await screen.findByRole( 'option', { name: 'Add files' } );
		expect(
			screen.queryByRole( 'option', { name: /^Start site(?: |$)/ } )
		).not.toBeInTheDocument();
		expect( screen.queryByRole( 'option', { name: 'Stop site' } ) ).not.toBeInTheDocument();
	} );

	it.each( [ false, true ] )(
		'omits the Auto-start command and chip for a stopped site with the preference set to %s',
		async ( autoStartSiteOnChat ) => {
			await setup(
				{ onStartSite: vi.fn() },
				createFakeConnector( { preferences: { autoStartSiteOnChat } } )
			);
			fireEvent.click( screen.getByRole( 'button', { name: 'Add' } ) );
			expect( await screen.findByRole( 'option', { name: 'Start site' } ) ).toBeVisible();
			expect( screen.queryByRole( 'option', { name: /^Auto-start\b/ } ) ).not.toBeInTheDocument();
			expect(
				screen.queryByRole( 'button', { name: 'Remove Auto-start' } )
			).not.toBeInTheDocument();
		}
	);

	it( 'restores text and files after a rejected send', async () => {
		const onSend = vi.fn().mockRejectedValue( new Error( 'Disconnected' ) );
		const { input } = await setup( { onSend } );
		setComposerText( input, 'Please read this' );
		upload( 'notes.txt' );
		await screen.findByRole( 'button', { name: 'Preview notes.txt' } );
		fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
		await waitFor( () => expect( onSend ).toHaveBeenCalled() );
		await waitFor( () => expect( composerText( input ) ).toBe( 'Please read this' ) );
		expect( screen.getByText( 'notes.txt' ) ).toBeVisible();
	} );
} );

describe( 'Annotation attachments in the composer', () => {
	it( 'preserves staged notes when sending is blocked', async () => {
		const ref = createRef< ComposerHandle >();
		stageNote( 'Use note' );
		const { onSend } = await setup( {
			ref,
			annotationSiteId: SITE,
			notice: { message: 'Connect a provider.' },
		} );
		await act( async () => {
			await ref.current!.send();
		} );
		expect( onSend ).not.toHaveBeenCalled();
		expect( getSiteAnnotations( SITE ).notes.filter( ( note ) => note.staged ) ).toHaveLength( 1 );
	} );

	it( 'preserves image identities across ordinary attachments and multiple annotations', async () => {
		saveComposerDraft( 'test', { text: '', attachments: [ image( 'ordinary' ) ] } );
		stageNote( 'Use first', [ image( 'first' ) ] );
		stageNote( 'Use second', [ image( 'second' ) ] );
		const { onSend } = await setup( { model: 'balanced', annotationSiteId: SITE } );
		fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
		await waitFor( () => expect( onSend ).toHaveBeenCalledOnce() );
		expect( onSend ).toHaveBeenCalledWith(
			expect.stringContaining( 'Attached images (in attachment order): 2\n' ),
			expect.objectContaining( {
				images: [ image( 'ordinary' ), image( 'first' ), image( 'second' ) ].map(
					( { kind: _kind, ...attachment } ) => attachment
				),
				visualAnnotations: [
					{ comment: '', imageIds: [ 'ordinary' ] },
					expect.objectContaining( { imageIds: [ 'first' ] } ),
					expect.objectContaining( { imageIds: [ 'second' ] } ),
				],
			} )
		);
		expect( onSend ).toHaveBeenCalledWith(
			expect.stringContaining( 'Attached images (in attachment order): 3\n' ),
			expect.anything()
		);
	} );

	it( 'validates newly added chat images against staged annotation images before sending', async () => {
		saveComposerDraft( 'test', {
			text: 'Keep my instructions',
			attachments: [ image( 'ordinary' ) ],
		} );
		stageNote( 'Full', [ image( 'a' ), image( 'b' ), image( 'c' ), image( 'd' ) ] );
		const { onSend, input } = await setup( { annotationSiteId: SITE } );
		fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
		expect( onSend ).not.toHaveBeenCalled();
		expect( screen.getByRole( 'alert' ) ).toHaveTextContent( 'You can attach up to 4 images' );
		expect( errorToasts() ).toEqual( [] );
		expect( composerText( input ) ).toBe( 'Keep my instructions' );
		expect( getSiteAnnotations( SITE ).notes ).toHaveLength( 1 );
		expect( getComposerDraft( 'test' ).attachments ).toHaveLength( 1 );
	} );

	it.each( [ false, true ] )(
		'restores queued files as editable attachments (remove: %s)',
		async ( remove ) => {
			const ref = createRef< ComposerHandle >();
			const { onSend } = await setup( { ref } );
			const file = {
				id: 'file',
				name: 'reference.css',
				path: '/tmp/reference.css',
				mimeType: 'text/css',
				size: 20,
			};
			act( () => ref.current!.replaceDraft( 'Queued', { files: [ file ] } ) );
			expect( screen.getByRole( 'listitem', { name: /^reference.css,/ } ) ).toBeVisible();
			if ( remove ) {
				fireEvent.click( screen.getByRole( 'button', { name: 'Remove attachment' } ) );
			}
			fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
			await waitFor( () => expect( onSend ).toHaveBeenCalledOnce() );
			expect( onSend ).toHaveBeenCalledWith(
				expect.any( String ),
				expect.objectContaining( { files: remove ? [] : [ file ] } )
			);
		}
	);

	it( 'queues staged annotations with a draft when steering is unavailable', async () => {
		stageNote( 'Make the heading shorter' );
		const { input, onSend } = await setup( { busy: true, annotationSiteId: SITE } );
		setComposerText( input, 'Also check mobile' );
		fireEvent.keyDown( input, { key: 'Enter' } );
		await waitFor( () => expect( onSend ).toHaveBeenCalledOnce() );
		expect( onSend.mock.calls[ 0 ][ 1 ]?.visualAnnotations?.length ).toBeGreaterThan( 0 );
	} );
	it.each( [ 'annotation', 'image' ] )(
		'removes a mixed %s attachment independently',
		async ( removed ) => {
			saveComposerDraft( 'test', {
				text: 'Keep my message',
				attachments: [ image( 'ordinary' ) ],
			} );
			stageNote( 'Make the heading shorter' );
			const { input } = await setup( { annotationSiteId: SITE } );
			const groups = screen.getAllByLabelText( 'Attachments' );
			expect( groups ).toHaveLength( 1 );
			const row = within( groups[ 0 ] );
			expect( row.getByRole( 'listitem', { name: /^1 annotation,/ } ) ).toBeVisible();
			expect( row.getByRole( 'listitem', { name: /^ordinary.png,/ } ) ).toBeVisible();
			fireEvent.click(
				row.getAllByRole( 'button', { name: 'Remove attachment' } )[
					removed === 'annotation' ? 0 : 1
				]
			);
			expect( composerText( input ) ).toBe( 'Keep my message' );
			expect( getSiteAnnotations( SITE ).notes ).toHaveLength( removed === 'annotation' ? 0 : 1 );
			expect( getComposerDraft( 'test' ).attachments ).toHaveLength( removed === 'image' ? 0 : 1 );
		}
	);

	it( 'shows annotations above the text and sends both together', async () => {
		saveComposerDraft( 'test', { text: 'Keep my message', attachments: [] } );
		stageNote( 'Make the heading shorter' );
		const { input, onSend } = await setup( { annotationSiteId: SITE } );
		expect( screen.getByRole( 'listitem', { name: /^1 annotation,/ } ) ).toBeVisible();
		expect( composerText( input ) ).toBe( 'Keep my message' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
		await waitFor( () =>
			expect( onSend ).toHaveBeenCalledWith(
				expect.stringMatching( /^Keep my message\n\n/ ),
				expect.objectContaining( {
					visualAnnotations: [
						{ comment: 'Keep my message' },
						expect.objectContaining( { comment: 'Make the heading shorter' } ),
					],
				} )
			)
		);
		await waitFor( () =>
			expect( screen.queryByRole( 'listitem', { name: /^1 annotation,/ } ) ).not.toBeInTheDocument()
		);
		expect( getSiteAnnotations( SITE ).notes ).toHaveLength( 0 );
	} );

	it( 'reviews images, navigates notes, and deletes an individual annotation', async () => {
		stageNote( 'Make the heading shorter', [ image( 'capture' ) ] );
		const second = stageNote( 'Make the background warmer' );
		const review = vi.fn();
		const unsubscribe = subscribeAnnotationReview( SITE, review );
		try {
			const { user } = await setup( { annotationSiteId: SITE } );
			const chip = screen.getByRole( 'button', { name: '2 annotations' } );
			expect( within( chip ).getByRole( 'img', { name: 'capture.png' } ) ).toBeVisible();
			await user.click( chip );
			const firstEdit = await screen.findByRole( 'button', {
				name: 'Edit annotation 1: Make the heading shorter',
			} );
			expect( firstEdit ).not.toHaveFocus();
			expect( firstEdit ).toHaveTextContent( /^1Make the heading shorter$/ );
			expect( within( firstEdit ).getByRole( 'img', { name: 'capture.png' } ) ).toBeVisible();
			await user.keyboard( '{Escape}' );
			await user.keyboard( '{Enter}' );
			await waitFor( () =>
				expect( screen.getAllByRole( 'button', { name: /Edit annotation/ } )[ 0 ] ).toHaveFocus()
			);
			await user.keyboard( '{ArrowDown}' );
			expect(
				screen.getByRole( 'button', { name: 'Edit annotation 2: Make the background warmer' } )
			).toHaveFocus();
			await user.keyboard( '{ArrowUp}' );
			expect(
				screen.getByRole( 'button', { name: 'Edit annotation 1: Make the heading shorter' } )
			).toHaveFocus();
			const remove = screen.getByRole( 'button', {
				name: 'Delete annotation 1: Make the heading shorter',
			} );
			await user.click( remove );
			expect( getSiteAnnotations( SITE ).notes.map( ( note ) => note.id ) ).toEqual( [ second ] );
			expect( screen.queryByRole( 'img', { name: 'capture.png' } ) ).not.toBeInTheDocument();
			await waitFor( () =>
				expect(
					screen.getByRole( 'button', { name: 'Edit annotation 2: Make the background warmer' } )
				).toHaveFocus()
			);
			await user.keyboard( '{Escape}' );
			expect( screen.getByRole( 'button', { name: '1 annotation' } ) ).toHaveFocus();
			await user.click( screen.getByRole( 'button', { name: '1 annotation' } ) );
			expect( review ).toHaveBeenCalledExactlyOnceWith( second );
			expect(
				screen.queryByRole( 'button', { name: 'Edit annotation 2: Make the background warmer' } )
			).not.toBeInTheDocument();
		} finally {
			unsubscribe();
		}
	} );

	it( 'switches from annotations to a file preview without moving focus back', async () => {
		stageNote( 'Make the heading shorter' );
		stageNote( 'Second note' );
		const { user } = await setup( { annotationSiteId: SITE } );
		upload( 'notes.txt' );
		const annotations = screen.getByRole( 'button', { name: '2 annotations' } );
		const file = await screen.findByRole( 'button', { name: 'Preview notes.txt' } );

		await user.click( annotations );
		await screen.findByRole( 'dialog', { name: 'Annotations' } );
		await user.click( file );

		await screen.findByRole( 'dialog', { name: 'notes.txt' } );
		await waitFor( () => expect( file ).toHaveFocus() );
		expect( annotations ).toHaveAttribute( 'aria-expanded', 'false' );
		await user.keyboard( '{Escape}' );
		await waitFor( () => expect( file ).toHaveFocus() );
	} );

	it( 'previews an annotation image without closing review or moving focus', async () => {
		stageNote( '', [ image( 'capture' ) ] );
		stageNote( 'Second note' );
		const { user, input } = await setup( { annotationSiteId: SITE } );
		const trigger = screen.getByRole( 'button', { name: '2 annotations' } );
		await user.click( trigger );
		const review = await screen.findByRole( 'dialog', { name: 'Annotations' } );
		const thumbnail = within( review ).getByRole( 'img', { name: 'capture.png' } );
		await user.hover( thumbnail );

		expect( await screen.findByRole( 'tooltip', { name: 'capture.png' } ) ).toBeVisible();
		expect( review ).toBeVisible();
		expect( trigger ).toHaveFocus();
		await user.unhover( thumbnail );
		await waitFor( () =>
			expect( screen.queryByRole( 'tooltip', { name: 'capture.png' } ) ).not.toBeInTheDocument()
		);
		await user.click( input );
		await waitFor( () => expect( review ).not.toBeInTheDocument() );
		expect( input ).toHaveFocus();
	} );

	it.each( [ 'pointer', 'keyboard' ] )(
		'returns focus to the composer after deleting the last annotation with the %s',
		async ( method ) => {
			stageNote( 'Make the heading shorter' );
			const { user, input } = await setup( { annotationSiteId: SITE } );
			const chip = screen.getByRole( 'button', { name: '1 annotation' } );
			const remove = screen.getByRole( 'button', {
				name: 'Remove attachment',
			} );
			if ( method === 'keyboard' ) {
				chip.focus();
				await user.tab();
				expect( remove ).toHaveFocus();
				await user.keyboard( '{Enter}' );
			} else {
				await user.click( remove );
			}

			await waitFor( () => expect( input ).toHaveFocus() );
			expect( screen.queryByRole( 'dialog', { name: 'Annotations' } ) ).not.toBeInTheDocument();
			expect( screen.queryByRole( 'button', { name: '1 annotation' } ) ).not.toBeInTheDocument();
		}
	);

	it( 'groups staged notes and removes them together without changing the text after a rejected send', async () => {
		saveComposerDraft( 'test', { text: 'Keep my message', attachments: [] } );
		stageNote( 'Make the heading shorter' );
		stageNote( 'Make the background warmer' );
		const onSend = vi.fn().mockRejectedValue( new Error( 'Disconnected' ) );
		const { input } = await setup( { onSend, annotationSiteId: SITE } );
		fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
		await waitFor( () => expect( onSend ).toHaveBeenCalled() );
		expect( screen.getByRole( 'listitem', { name: /^2 annotations,/ } ) ).toBeVisible();
		expect( screen.getAllByRole( 'button', { name: 'Remove attachment' } ) ).toHaveLength( 1 );
		expect( onSend ).toHaveBeenCalledWith(
			expect.stringContaining( 'Make the background warmer' ),
			expect.objectContaining( {
				visualAnnotations: [
					{ comment: 'Keep my message' },
					expect.objectContaining( { comment: 'Make the heading shorter' } ),
					expect.objectContaining( { comment: 'Make the background warmer' } ),
				],
			} )
		);
		fireEvent.click( screen.getByRole( 'button', { name: 'Remove attachment' } ) );
		expect( composerText( input ) ).toBe( 'Keep my message' );
		expect( screen.queryByRole( 'listitem', { name: /^2 annotations,/ } ) ).not.toBeInTheDocument();
		expect( getSiteAnnotations( SITE ).notes ).toHaveLength( 0 );
	} );
} );

describe( 'Composer model picker', () => {
	it( 'falls back to WordPress.com when a pinned conversation has no key', async () => {
		await setup( { entries: [ sessionContextEntry( 'anthropic' ) ] } );

		const trigger = await modelButton();
		await waitFor( () =>
			expect( trigger ).toHaveAccessibleDescription( 'Fast · WordPress.com · AI usage unavailable' )
		);
		fireEvent.click( trigger );
		await screen.findByRole( 'menuitemradio', { name: /^Fast/ } );
		expect(
			screen.queryByRole( 'menuitemradio', { name: /^Sonnet 5.6/ } )
		).not.toBeInTheDocument();
	} );

	it( 'shows only the free allowance percentage while free credits remain', async () => {
		const connector = createFakeConnector();
		connector.getStudioAssistantQuota.mockResolvedValue( {
			costCap: 1_000_000,
			costUsage: 0,
			studioCodeAiHasAccess: true,
			hasPaymentMethod: true,
			allowanceRemaining: 200_000,
			purchasedRemaining: 1_000_000,
			purchasedAtTopUp: 5_000_000,
		} as StudioAssistantQuota );
		await setup( {}, connector );

		const trigger = await modelButton();
		await waitFor( () =>
			expect( trigger ).toHaveAccessibleDescription( 'Fast · WordPress.com · 20% free left' )
		);
	} );

	it( 'keeps the paid tiers unlocked after the purchased credits are spent', async () => {
		const connector = createFakeConnector();
		connector.getStudioAssistantQuota.mockResolvedValue( {
			allowanceRemaining: 16_000_000,
			purchasedRemaining: 0,
			purchasedAtTopUp: 500_000,
		} as StudioAssistantQuota );
		await setup( {}, connector );

		fireEvent.click( await modelButton() );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: /^Other models/ } ) );
		for ( const tier of [ 'Balanced', 'Strong' ] ) {
			await waitFor( () =>
				expect(
					screen.getByRole( 'menuitemradio', { name: new RegExp( `^${ tier }` ) } )
				).not.toHaveAttribute( 'aria-disabled' )
			);
		}
	} );

	it( 'unlocks the paid tiers for Automatticians without purchased credits', async () => {
		const connector = createFakeConnector( {
			user: { ...TEST_USER, email: 'person@automattic.com' },
		} );
		connector.getStudioAssistantQuota.mockResolvedValue( {
			purchasedRemaining: 0,
		} as StudioAssistantQuota );
		await setup( {}, connector );

		fireEvent.click( await modelButton() );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: /^Other models/ } ) );
		for ( const tier of [ 'Balanced', 'Strong' ] ) {
			await waitFor( () =>
				expect(
					screen.getByRole( 'menuitemradio', { name: new RegExp( `^${ tier }` ) } )
				).not.toHaveAttribute( 'aria-disabled' )
			);
		}
	} );

	it( 'keeps the picked provider pin in the fresh session cache after a family switch', async () => {
		const connector = createFakeConnector( {}, { getAiSettings: async () => ANTHROPIC_KEY } );
		const fresh = makeSession( { id: 'fresh-session' } );
		connector.createSession.mockResolvedValue( fresh );
		connector.setSessionProvider.mockRejectedValueOnce( new Error( 'temporarily unavailable' ) );
		const onSwitchSession = vi.fn();
		const { queryClient } = await setup(
			{
				model: 'balanced',
				entries: [
					{
						type: 'custom',
						id: 'user-prompt-1',
						customType: 'studio.user_prompt',
						data: { text: 'Make the header calmer' },
					} as SessionEntry,
				],
				ownerSiteId: 'site-1',
				onSwitchSession,
			},
			connector
		);

		fireEvent.click( await modelButton() );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: /^Other models/ } ) );
		fireEvent.click( await screen.findByRole( 'menuitemradio', { name: /^Sonnet 5.6/ } ) );
		const dialog = await screen.findByRole( 'dialog', {
			name: 'Start a new chat with Sonnet 5.6?',
		} );
		expect( connector.createSession ).not.toHaveBeenCalled();
		expect( dialog ).toHaveAccessibleDescription(
			'Earlier messages stay in this chat. You can come back to it anytime.'
		);
		fireEvent.click( within( dialog ).getByRole( 'button', { name: 'Start new chat' } ) );

		await waitFor( () => expect( connector.setSessionProvider ).toHaveBeenCalledOnce() );
		const retry = within( dialog ).getByRole( 'button', { name: 'Start new chat' } );
		await waitFor( () => expect( retry ).toBeEnabled() );
		fireEvent.click( retry );
		await waitFor( () => expect( onSwitchSession ).toHaveBeenCalledWith( 'fresh-session' ) );
		expect( connector.createSession ).toHaveBeenCalledOnce();
		expect( connector.setSessionProvider ).toHaveBeenCalledWith(
			'fresh-session',
			'anthropic',
			'claude-sonnet-5-6'
		);
		const cached = queryClient.getQueryData< LoadedAiSession >( [
			...SESSIONS_QUERY_KEY,
			'fresh-session',
		] );
		expect( cached?.summary ).toEqual( fresh );
		expect( cached?.entries ).toEqual( [
			expect.objectContaining( {
				customType: 'studio.session_context',
				data: { provider: 'anthropic-api-key', model: 'claude-sonnet-5-6' },
			} ),
		] );
	} );
} );

describe( 'WordPress.com credit notices', () => {
	const low = { ...OUT_OF_CREDITS, allowanceRemaining: 8 };
	const label = '8% free left.';

	it( 'opens the credit pack in Usage when credits run out', async () => {
		const connector = createFakeConnector(
			{},
			{
				getStudioAssistantQuota: async () => OUT_OF_CREDITS,
				getStudioAssistantTopUpPricing: async () => ( {
					options: [ { credits: 100000, display: '$7.50' } ],
				} ),
			}
		);
		const { history } = await setup( {}, connector );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Add credits' } ) );
		await waitFor( () =>
			expect( history.location.search ).toContain( 'settingsFocus=add-credits' )
		);
		expect( connector.openExternalUrl ).not.toHaveBeenCalled();
	} );

	it( 'keeps sending available when credits run low', async () => {
		const connector = createFakeConnector(
			{},
			{ getStudioAssistantQuota: async () => low, getStudioAssistantTopUpPricing: async () => null }
		);
		const { input, onSend } = await setup( {}, connector );
		const notice = ( await screen.findByText( label ) ).closest< HTMLElement >(
			'[role="status"]'
		)!;
		expect( notice ).toBeVisible();
		expect( notice ).not.toHaveAttribute( 'data-feedback' );
		expect( within( notice ).getByRole( 'button' ) ).toHaveAccessibleName(
			'Dismiss credit notice'
		);
		setComposerText( input, 'Keep going' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
		await waitFor( () => expect( onSend ).toHaveBeenCalledOnce() );
	} );

	it( 'keeps a dismissal across chats and re-arms after a top-up', async () => {
		let balance = low;
		const connector = createFakeConnector( {}, { getStudioAssistantQuota: async () => balance } );
		const { queryClient, unmount, user } = await setup( {}, connector );
		const dismiss = await screen.findByRole( 'button', { name: 'Dismiss credit notice' } );
		await user.hover( dismiss );
		expect(
			await screen.findByText( 'Dismiss', { selector: '[data-slot="tooltip-content"]' } )
		).toBeVisible();
		await user.click( dismiss );
		await waitFor( () => expect( screen.queryByText( label ) ).not.toBeInTheDocument() );
		unmount();
		renderWithProviders(
			<Composer
				busy={ false }
				model="balanced"
				sessionId="another"
				onSend={ vi.fn() }
				onInterrupt={ interrupt }
			/>,
			{ connector, queryClient }
		);
		await modelButton();
		expect( screen.queryByText( label ) ).not.toBeInTheDocument();
		balance = { ...low, purchasedRemaining: 100, purchasedAtTopUp: 100 };
		await act( () => queryClient.refetchQueries( { queryKey: [ 'assistant-quota' ] } ) );
		balance = { ...balance, allowanceRemaining: 0, purchasedRemaining: 8 };
		await act( () => queryClient.refetchQueries( { queryKey: [ 'assistant-quota' ] } ) );
		expect( await screen.findByText( '8 credits left.' ) ).toBeVisible();
	} );

	it( 'stays quiet in a chat using another provider', async () => {
		const connector = createFakeConnector(
			{},
			{ getStudioAssistantQuota: async () => low, getAiSettings: async () => ANTHROPIC_KEY }
		);
		await setup( { provider: 'anthropic' }, connector );
		await waitFor( () => expect( connector.getStudioAssistantQuota ).toHaveBeenCalled() );
		expect( screen.queryByText( label ) ).not.toBeInTheDocument();
	} );
} );

describe( 'Composer as a form field', () => {
	it( 'shows the credits notice while the form owns submission', async () => {
		const connector = createFakeConnector(
			{},
			{ getStudioAssistantQuota: async () => OUT_OF_CREDITS }
		);
		await setup( { variant: 'field' }, connector );
		expect( await screen.findByText( 'You’re out of WordPress.com AI credits.' ) ).toBeVisible();
		expect( screen.getByRole( 'button', { name: 'Add credits' } ) ).toBeVisible();
		expect( screen.queryByRole( 'button', { name: 'Send message' } ) ).not.toBeInTheDocument();
	} );

	it( 'has no send control and hands its draft over through the ref', async () => {
		const onModelChange = vi.fn();
		const { connector, ref, input, onSend } = await setup( {
			variant: 'field',
			model: 'balanced',
			sessionId: undefined,
			placeholder: 'Describe the site',
			onModelChange,
		} );

		expect( screen.queryByRole( 'button', { name: 'Send message' } ) ).not.toBeInTheDocument();
		expect( screen.getByRole( 'button', { name: 'Add' } ) ).toBeInTheDocument();
		expect( ref.current?.getSubmission() ).toBeNull();

		expect( input ).toHaveAttribute( 'aria-placeholder', 'Describe the site' );
		setComposerText( input, 'A bright ceramics portfolio' );
		fireEvent.keyDown( input, { key: 'Enter' } );
		fireEvent.keyDown( input, { key: 'Enter', ctrlKey: true } );
		fireEvent.keyDown( input, { key: 'Enter', metaKey: true } );
		expect( onSend ).not.toHaveBeenCalled();

		fireEvent.change( screen.getByLabelText( 'Upload attachments' ), {
			target: { files: [ new File( [ 'image-bytes' ], 'moodboard.png', { type: 'image/png' } ) ] },
		} );
		await screen.findByRole( 'listitem', { name: /^moodboard\.png/ } );
		expect( ref.current?.getSubmission() ).toMatchObject( {
			prompt: 'A bright ceramics portfolio',
			attachments: { images: [ expect.objectContaining( { name: 'moodboard.png' } ) ], files: [] },
		} );

		fireEvent.click( await modelButton() );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: /^Other models/ } ) );
		fireEvent.click( await screen.findByRole( 'menuitemradio', { name: /^Fast/ } ) );
		expect( onModelChange ).toHaveBeenCalledWith( 'fast', 'wpcom' );
		expect( connector.setSessionModel ).not.toHaveBeenCalled();
	} );
} );

describe( 'Composer sending', () => {
	it.each( [
		{ label: 'Send message', props: {}, text: 'Build a homepage' },
		{ label: 'Stop response', props: { busy: true }, text: '' },
	] )( 'shows the $label control’s tooltip', async ( { label, props, text } ) => {
		const { input, user } = await setup( props );
		if ( text ) {
			setComposerText( input, text );
		}
		await user.hover( screen.getByRole( 'button', { name: label } ) );
		expect( await screen.findByText( label ) ).toBeVisible();
	} );

	it.each( [ 'attachment', 'annotation' ] )(
		'keeps Send available for an %s without text when the site can start',
		async ( content ) => {
			if ( content === 'attachment' ) {
				saveComposerDraft( 'test', { text: '', attachments: [ image( 'ordinary' ) ] } );
			} else {
				stageNote( 'Shorten this heading' );
			}
			const onStartSite = vi.fn();
			await setup( { onStartSite, annotationSiteId: SITE } );
			expect( screen.getByRole( 'button', { name: 'Send message' } ) ).toBeEnabled();
			expect( screen.queryByRole( 'button', { name: 'Start site' } ) ).not.toBeInTheDocument();
			expect( onStartSite ).not.toHaveBeenCalled();
		}
	);

	it( 'keeps Stop available during an active response when the site can start', async () => {
		await setup( { busy: true, onStartSite: vi.fn() } );
		expect( screen.getByRole( 'button', { name: 'Stop response' } ) ).toBeEnabled();
		expect( screen.queryByRole( 'button', { name: 'Start site' } ) ).not.toBeInTheDocument();
	} );

	it( 'holds sends behind the out-of-credits notice', async () => {
		const connector = createFakeConnector();
		connector.getStudioAssistantQuota.mockResolvedValue( OUT_OF_CREDITS );
		const { input, onSend } = await setup( {}, connector );

		const notice = await screen.findByRole( 'alert' );
		expect( notice ).toHaveTextContent( 'You’re out of WordPress.com AI credits.' );
		expect( within( notice ).getByRole( 'button', { name: 'Add credits' } ) ).toBeInTheDocument();

		setComposerText( input, 'One more' );
		fireEvent.keyDown( input, { key: 'Enter' } );
		expect( onSend ).not.toHaveBeenCalled();
		expect( composerText( input ) ).toBe( 'One more' );
	} );

	it( 'does not hold an Anthropic chat behind WordPress.com credits', async () => {
		const connector = createFakeConnector( {}, { getAiSettings: async () => ANTHROPIC_KEY } );
		connector.getStudioAssistantQuota.mockResolvedValue( OUT_OF_CREDITS );
		const { input, onSend } = await setup(
			{ model: 'claude-sonnet-5-6', entries: [ sessionContextEntry( 'anthropic' ) ] },
			connector
		);
		const trigger = await modelButton();
		await waitFor( () =>
			expect( trigger ).toHaveAccessibleDescription( 'Sonnet 5.6 · Anthropic' )
		);

		setComposerText( input, 'One more' );
		fireEvent.keyDown( input, { key: 'Enter' } );

		await waitFor( () => expect( onSend ).toHaveBeenCalled() );
		expect( screen.queryByRole( 'alert' ) ).not.toBeInTheDocument();
	} );

	it( 'queues skill commands during work', async () => {
		const { input, onSend } = await setup( { busy: true } );
		setComposerText( input, '/annotate' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Queue message' } ) );

		await waitFor( () => expect( onSend ).toHaveBeenCalledOnce() );
		expect( onSend.mock.calls[ 0 ][ 0 ] ).toBe( '/annotate' );
	} );
} );

describe( 'Composer drafts and attachments', () => {
	it( 'keeps typing available and waits for a chosen image before sending', async () => {
		const { input, user, onSend } = await setup( { model: 'balanced' } );
		const pendingRead = deferred< void >();
		const readAsDataURL = FileReader.prototype.readAsDataURL;
		const reader = vi
			.spyOn( FileReader.prototype, 'readAsDataURL' )
			.mockImplementationOnce( function ( this: FileReader, blob ) {
				void pendingRead.promise.then( () => readAsDataURL.call( this, blob ) );
			} );
		try {
			fireEvent.change( screen.getByLabelText( 'Upload attachments' ), {
				target: { files: [ new File( [ 'photo' ], 'photo.png', { type: 'image/png' } ) ] },
			} );
			expect(
				screen.getByText( 'Attaching file…', { selector: '[role="status"]' } )
			).toBeInTheDocument();
			await user.click( input );
			await user.keyboard( 'Use this photo{Enter}' );
			expect( composerText( input ) ).toBe( 'Use this photo' );
			expect( screen.getByRole( 'button', { name: 'Send message' } ) ).toHaveAttribute(
				'aria-disabled',
				'true'
			);
			expect( onSend ).not.toHaveBeenCalled();

			pendingRead.resolve();
			await screen.findByRole( 'button', { name: 'Preview photo.png' } );
			expect(
				screen.getByText( 'Attachments ready', { selector: '[role="status"]' } )
			).toBeInTheDocument();
			await user.keyboard( '{Enter}' );
			await waitFor( () => expect( onSend ).toHaveBeenCalledOnce() );
			expect( onSend.mock.calls[ 0 ][ 0 ] ).toBe( 'Use this photo' );
			expect( onSend.mock.calls[ 0 ][ 1 ]?.images ).toEqual( [
				expect.objectContaining( { name: 'photo.png', dataBase64: 'cGhvdG8=' } ),
			] );
		} finally {
			reader.mockRestore();
		}
	} );

	it( 'reserves each image immediately and skips only the canceled read', async () => {
		const { onSend, user } = await setup( { model: 'balanced' } );
		const files = [ 'first.png', 'second.png', 'third.png' ].map(
			( name ) => new File( [ name ], name, { type: 'image/png' } )
		);
		fireEvent.change( screen.getByLabelText( 'Upload attachments' ), { target: { files } } );
		const list = within( screen.getByRole( 'list', { name: 'Attachments' } ) );
		expect( list.getAllByRole( 'listitem' ) ).toHaveLength( 3 );
		expect(
			screen.getByText( 'Attaching files…', { selector: '[role="status"]' } )
		).toBeInTheDocument();
		fireEvent.click( list.getByRole( 'button', { name: 'Cancel attaching second.png' } ) );
		expect( list.getAllByRole( 'listitem' ) ).toHaveLength( 2 );
		await list.findByRole( 'button', { name: 'Preview third.png' } );
		await user.click( screen.getByRole( 'button', { name: 'Send message' } ) );
		await waitFor( () => expect( onSend ).toHaveBeenCalledOnce() );
		expect( onSend.mock.calls[ 0 ][ 1 ]?.images?.map( ( image ) => image.name ) ).toEqual( [
			'first.png',
			'third.png',
		] );
		expect( screen.queryByText( 'Attachments ready' ) ).not.toBeInTheDocument();
	} );

	it.each( [ true, false ] )(
		'reports partial attachment failures without announcing success (invalid first: %s)',
		async ( invalidFirst ) => {
			const { container, input } = await setup( { model: 'balanced' } );
			const image = new File( [ 'image' ], 'photo.png', { type: 'image/png' } );
			const oversized = new File(
				[ new Uint8Array( STUDIO_CHAT_MAX_IMAGE_BYTES + 1 ) ],
				'large.png',
				{ type: 'image/png' }
			);
			fireEvent.change( screen.getByLabelText( 'Upload attachments' ), {
				target: { files: invalidFirst ? [ oversized, image ] : [ image, oversized ] },
			} );
			await screen.findByRole( 'button', { name: 'Preview photo.png' } );
			const alert = await screen.findByRole( 'alert' );
			expect( alert ).toHaveTextContent( 'Images must be 5 MB or smaller.' );
			expect(
				screen.queryByRole( 'button', { name: /^Cancel attaching/ } )
			).not.toBeInTheDocument();
			expect(
				container.querySelector( '[role="status"][aria-atomic="true"]' )
			).toBeEmptyDOMElement();
			expect( screen.queryByText( 'large.png' ) ).not.toBeInTheDocument();
			expect(
				screen.queryByRole( 'button', { name: /^(Retry|Remove)$/ } )
			).not.toBeInTheDocument();
			expect( screen.getByRole( 'button', { name: 'Send message' } ) ).not.toHaveAttribute(
				'aria-disabled',
				'true'
			);
			fireEvent.click(
				within( screen.getByRole( 'alert' ) ).getByRole( 'button', { name: 'Close' } )
			);
			expect( screen.queryByRole( 'alert' ) ).not.toBeInTheDocument();
			expect( input ).toHaveFocus();
			expect( screen.getByRole( 'button', { name: 'Preview photo.png' } ) ).toBeVisible();
			expect( screen.getByRole( 'button', { name: 'Send message' } ) ).not.toHaveAttribute(
				'aria-disabled',
				'true'
			);
		}
	);

	it( 'keeps accepted images sendable and reports excess images once outside the composer', async () => {
		const { input } = await setup( { model: 'balanced' } );
		setComposerText( input, 'Review these' );
		fireEvent.change( screen.getByLabelText( 'Upload attachments' ), {
			target: {
				files: Array.from(
					{ length: 6 },
					( _, i ) => new File( [ 'image' ], i + '.png', { type: 'image/png' } )
				),
			},
		} );
		await waitFor( () =>
			expect( errorToasts() ).toEqual( [ 'You can attach up to 4 images per message' ] )
		);
		expect( screen.getAllByRole( 'button', { name: /^Preview .*png/ } ) ).toHaveLength( 4 );
		expect( screen.queryByRole( 'button', { name: 'Retry' } ) ).not.toBeInTheDocument();
		expect( screen.queryByRole( 'alert' ) ).not.toBeInTheDocument();
		expect( screen.getByRole( 'button', { name: 'Send message' } ) ).not.toHaveAttribute(
			'aria-disabled',
			'true'
		);
	} );

	it( 'closes a failed upload with one action and returns focus to the draft', async () => {
		const connector = createFakeConnector();
		connector.getFilePath.mockRejectedValueOnce( new Error( 'Upload failed' ) );
		const { input, onSend } = await setup( {}, connector );
		setComposerText( input, 'Keep' );
		upload( 'missing.txt' );
		const alert = await screen.findByRole( 'alert' );
		const close = within( alert ).getByRole( 'button' );
		expect( close ).toHaveAccessibleName( 'Close' );
		expect( alert ).toHaveAttribute( 'data-feedback', 'shake' );
		await waitFor( () => expect( alert ).not.toHaveAttribute( 'data-feedback', 'shake' ) );
		setComposerText( input, 'Keep this text' );
		expect( alert ).not.toHaveAttribute( 'data-feedback', 'shake' );
		fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
		expect( alert ).toHaveAttribute( 'data-feedback', 'shake' );
		expect( onSend ).not.toHaveBeenCalled();
		fireEvent.click( close );
		expect( input ).toHaveFocus();
		expect( connector.getFilePath ).toHaveBeenCalledOnce();
		expect( screen.queryByRole( 'alert' ) ).not.toBeInTheDocument();
		fireEvent.keyDown( input, { key: 'Enter' } );
		expect( onSend ).toHaveBeenCalledOnce();
		expect( onSend.mock.calls[ 0 ][ 0 ] ).toBe( 'Keep this text' );
		expect( onSend.mock.calls[ 0 ][ 1 ]?.files ).toEqual( [] );
	} );

	it( 'keeps successful attachments when a failed file is closed', async () => {
		const connector = createFakeConnector();
		connector.getFilePath
			.mockRejectedValueOnce( new Error( 'Upload failed' ) )
			.mockResolvedValueOnce( '/tmp/second.txt' );
		const { input, onSend } = await setup( {}, connector );
		setComposerText( input, 'Review the file' );
		upload( 'first.txt' );
		const alert = await screen.findByRole( 'alert' );
		upload( 'second.txt' );
		await screen.findByRole( 'button', { name: 'Preview second.txt' } );
		fireEvent.keyDown( input, { key: 'Enter' } );
		expect( onSend ).not.toHaveBeenCalled();
		fireEvent.click( within( alert ).getByRole( 'button', { name: 'Close' } ) );
		expect( screen.queryByRole( 'alert' ) ).not.toBeInTheDocument();
		fireEvent.keyDown( input, { key: 'Enter' } );
		expect( onSend ).toHaveBeenCalledOnce();
		expect( onSend.mock.calls[ 0 ][ 1 ]?.files?.map( ( file ) => file.name ) ).toEqual( [
			'second.txt',
		] );
	} );

	it( 'cancels a pending file by keyboard and ignores a late result', async () => {
		const connector = createFakeConnector();
		const pendingUpload = deferred< string >();
		connector.getFilePath.mockReturnValueOnce( pendingUpload.promise );
		const { container, input, user, onSend } = await setup( {}, connector );
		const status = container.querySelector( '[role="status"][aria-atomic="true"]' );
		expect( status ).toBeEmptyDOMElement();
		setComposerText( input, 'Keep my message' );
		upload( 'notes.txt' );
		expect( status ).toHaveTextContent( 'Attaching file…' );
		const cancel = screen.getByRole( 'button', { name: 'Cancel attaching notes.txt' } );
		act( () => cancel.focus() );
		await user.keyboard( '{Enter}' );
		expect( status ).toHaveTextContent( 'Attachment canceled' );
		expect( input ).toHaveFocus();
		expect( connector.getFilePath.mock.calls[ 0 ][ 1 ]?.aborted ).toBe( true );

		await act( async () => pendingUpload.resolve( '/tmp/notes.txt' ) );
		expect( screen.queryByRole( 'button', { name: 'Preview notes.txt' } ) ).not.toBeInTheDocument();
		await user.keyboard( '{Enter}' );
		await waitFor( () => expect( onSend ).toHaveBeenCalledOnce() );
		expect( onSend.mock.calls[ 0 ][ 0 ] ).toBe( 'Keep my message' );
		expect( onSend.mock.calls[ 0 ][ 1 ]?.files ).toEqual( [] );
	} );

	it.each( [ 'accepted', 'rejected' ] )(
		'keeps a %s reply send consistent after unmounting',
		async ( outcome ) => {
			const reply = { sessionId: 'test', entryId: 'source', excerpt: 'Earlier message' };
			saveComposerDraft( 'test', { text: 'Make it warmer', attachments: [], reply } );
			let finish!: () => void;
			const onSend = vi.fn(
				() =>
					new Promise< void >( ( resolve, reject ) => {
						finish = () =>
							outcome === 'accepted' ? resolve() : reject( new Error( 'Send failed' ) );
					} )
			);
			const { unmount } = await setup( { onSend } );
			fireEvent.click( screen.getByRole( 'button', { name: 'Send message' } ) );
			await waitFor( () => expect( onSend ).toHaveBeenCalled() );
			unmount();
			await act( async () => finish() );
			expect( getComposerDraft( 'test' ) ).toEqual(
				outcome === 'accepted'
					? { text: '', attachments: [] }
					: { text: 'Make it warmer', attachments: [], reply }
			);
		}
	);

	it( 'holds images back for a model its account says reads only text', async () => {
		const settings = aiSettings( 'local-llm', [ 'local-llm' ] );
		settings.accounts[ 'local-llm' ] = {
			connected: true,
			method: 'server',
			models: [ { id: 'local-llm/qwen3:0.6b', label: 'qwen3:0.6b', supportsImages: false } ],
		};
		const connector = createFakeConnector( {}, { getAiSettings: async () => settings } );
		saveComposerDraft( 'test', { text: 'What is this?', attachments: [ image( 'photo' ) ] } );
		const { input, onSend } = await setup( { model: 'local-llm/qwen3:0.6b' }, connector );
		await waitFor( () => expect( connector.getAiSettings ).toHaveBeenCalled() );

		const alert = await screen.findByRole( 'alert' );
		expect( alert ).toHaveTextContent( 'qwen3:0.6b can’t read images.' );
		fireEvent.click( within( alert ).getByRole( 'button', { name: 'Learn more' } ) );
		expect( connector.openExternalUrl ).toHaveBeenCalledWith(
			'https://wordpress.studio/docs/studio-code/choosing-an-ai-model-tier-in-studio-code/'
		);
		setComposerText( input, 'Describe the photo' );
		fireEvent.keyDown( input, { key: 'Enter' } );
		expect( alert ).toBeVisible();
		expect( alert.parentElement ).toHaveAttribute( 'data-blocking' );
		expect( within( alert ).queryByRole( 'button', { name: 'Close' } ) ).not.toBeInTheDocument();
		fireEvent.click( screen.getByRole( 'button', { name: 'Remove attachment' } ) );
		expect( screen.queryByRole( 'alert' ) ).not.toBeInTheDocument();
		expect( onSend ).not.toHaveBeenCalled();
	} );

	it( 'names Balanced and Strong and opens credit purchase when Fast cannot read images', async () => {
		saveComposerDraft( 'test', { text: 'What is this?', attachments: [ image( 'photo' ) ] } );
		const { history, onSend } = await setup( { model: 'fast' } );
		const alert = await screen.findByRole( 'alert' );
		expect( alert ).toHaveTextContent( 'Fast needs Balanced or Strong.' );
		fireEvent.click( within( alert ).getByRole( 'button', { name: 'Add credits' } ) );
		await waitFor( () =>
			expect( history.location.search ).toContain( 'settingsFocus=add-credits' )
		);
		expect( onSend ).not.toHaveBeenCalled();
	} );

	it( 'names Balanced and Strong and opens the model picker after credits unlock them', async () => {
		const connector = createFakeConnector();
		connector.getStudioAssistantQuota.mockResolvedValue( {
			allowanceRemaining: 16_000_000,
			purchasedRemaining: 0,
			purchasedAtTopUp: 500_000,
		} as StudioAssistantQuota );
		saveComposerDraft( 'test', { text: 'What is this?', attachments: [ image( 'photo' ) ] } );
		await setup( { model: 'fast' }, connector );
		await waitFor( () => expect( connector.getStudioAssistantQuota ).toHaveBeenCalled() );

		const alert = await screen.findByRole( 'alert' );
		expect( alert ).toHaveTextContent( 'Use Balanced or Strong.' );
		fireEvent.click( within( alert ).getByRole( 'button', { name: 'Models' } ) );
		expect( await screen.findByRole( 'menu', { name: 'Choose a model' } ) ).toBeVisible();
	} );

	it( 'stages a preview image URL without sending the draft', async () => {
		const { input, onSend } = await setup( { ownerSiteId: SITE, model: 'balanced' } );
		act( () =>
			pendingComposerFilesSlot.set( { siteId: SITE, files: [ 'data:image/png;base64,cGhvdG8=' ] } )
		);
		expect( await screen.findByRole( 'button', { name: 'Preview image.png' } ) ).toBeVisible();
		await waitFor( () => expect( input ).toHaveFocus() );
		expect( onSend ).not.toHaveBeenCalled();
	} );

	it( 'adds a preview screenshot to the draft and sends it as an ordinary image', async () => {
		saveComposerDraft( 'test', {
			text: 'Please update this page',
			attachments: [ image( 'reference' ) ],
		} );
		const { user, input, onSend } = await setup( { ownerSiteId: SITE, model: 'balanced' } );
		act( () =>
			pendingComposerFilesSlot.set( {
				siteId: SITE,
				files: [ new File( [ 'screenshot' ], 'screenshot.png', { type: 'image/png' } ) ],
			} )
		);

		expect( await screen.findByRole( 'button', { name: 'Preview screenshot.png' } ) ).toBeVisible();
		expect( screen.getByRole( 'button', { name: 'Preview reference.png' } ) ).toBeVisible();
		expect( composerText( input ) ).toBe( 'Please update this page' );
		await waitFor( () => expect( input ).toHaveFocus() );
		expect( onSend ).not.toHaveBeenCalled();
		await user.keyboard( '{Enter}' );

		await waitFor( () => expect( onSend ).toHaveBeenCalledOnce() );
		expect( onSend.mock.calls[ 0 ][ 1 ]?.images ).toEqual( [
			expect.objectContaining( { name: 'reference.png' } ),
			expect.objectContaining( { name: 'screenshot.png', dataBase64: 'c2NyZWVuc2hvdA==' } ),
		] );
	} );

	it( 'keeps screenshots for the matching site and lets the user remove them', async () => {
		const pending = {
			siteId: SITE,
			files: [ new File( [ 'screenshot' ], 'screenshot.png', { type: 'image/png' } ) ],
		};
		pendingComposerFilesSlot.set( pending );
		const other = await setup( { ownerSiteId: 'another-site' } );
		expect( pendingComposerFilesSlot.getSnapshot() ).toBe( pending );
		other.unmount();
		const { user, onSend } = await setup( { ownerSiteId: SITE } );
		await screen.findByRole( 'button', { name: 'Preview screenshot.png' } );

		await user.click( screen.getByRole( 'button', { name: 'Remove attachment' } ) );

		expect(
			screen.queryByRole( 'button', { name: 'Preview screenshot.png' } )
		).not.toBeInTheDocument();
		expect( pendingComposerFilesSlot.getSnapshot() ).toBeNull();
		expect( onSend ).not.toHaveBeenCalled();
	} );

	it.each( [ 'file', 'image' ] )(
		'opens a %s preview on hover without moving typing focus',
		async ( kind ) => {
			if ( kind === 'image' ) {
				saveComposerDraft( 'test', { text: '', attachments: [ image( 'reference' ) ] } );
			}
			const { user, input } = await setup( { annotationSiteId: SITE } );
			if ( kind === 'file' ) upload( 'notes.txt' );
			const label = kind === 'image' ? 'Preview reference.png' : 'Preview notes.txt';
			const trigger = await screen.findByRole( 'button', { name: label } );
			await user.click( input );

			await user.hover( trigger );

			const preview = await screen.findByRole( 'dialog', {
				name: kind === 'image' ? 'reference.png' : 'notes.txt',
			} );
			expect( preview ).toBeVisible();
			expect( trigger ).toHaveAttribute( 'aria-expanded', 'true' );
			expect( input ).toHaveFocus();
			await user.keyboard( '{Escape}' );
			await waitFor( () => expect( preview ).not.toBeInTheDocument() );
		}
	);

	it( 'opens an attachment preview on click and restores focus when dismissed', async () => {
		const { user } = await setup();
		upload( 'notes.txt' );
		const trigger = await screen.findByRole( 'button', { name: 'Preview notes.txt' } );

		await user.click( trigger );

		const preview = await screen.findByRole( 'dialog', { name: 'notes.txt' } );
		expect( within( preview ).getByText( 'notes.txt text' ) ).toBeInTheDocument();
		await user.unhover( trigger );
		expect( trigger ).toHaveAttribute( 'aria-expanded', 'true' );
		await user.keyboard( '{Escape}' );
		await waitFor( () => expect( preview ).not.toBeInTheDocument() );
		expect( trigger ).toHaveFocus();

		await user.keyboard( '{Enter}' );
		await screen.findByRole( 'dialog', { name: 'notes.txt' } );
		await user.keyboard( '{Escape}' );
		await waitFor( () => expect( trigger ).toHaveFocus() );
	} );

	it( 'previews file details even when no visual preview is available', async () => {
		saveComposerDraft( 'test', {
			text: '',
			attachments: [
				{
					id: 'document',
					kind: 'file',
					name: 'document.pdf',
					path: '/tmp/document.pdf',
					mimeType: 'application/pdf',
					size: 2048,
				},
			],
		} );
		const { user, input } = await setup();

		await user.click( screen.getByRole( 'button', { name: 'Preview document.pdf' } ) );

		const preview = await screen.findByRole( 'dialog', { name: 'document.pdf' } );
		expect( within( preview ).getByText( 'application/pdf · 2 KB' ) ).toBeInTheDocument();
		await user.click( input );
		await waitFor( () => expect( preview ).not.toBeInTheDocument() );
		expect( input ).toHaveFocus();
	} );

	it( 'removes an attachment without opening its preview', async () => {
		const { user } = await setup();
		upload( 'notes.txt' );
		await screen.findByRole( 'button', { name: 'Preview notes.txt' } );
		const status = screen.getByText( 'Attachments ready', { selector: '[role="status"]' } );

		await user.click( screen.getByRole( 'button', { name: 'Remove attachment' } ) );
		expect( status ).toBeEmptyDOMElement();

		expect( screen.queryByRole( 'listitem', { name: /^notes\.txt/ } ) ).not.toBeInTheDocument();
		expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();
	} );

	it( 'restores text and attachments independently for each session', async () => {
		function SwitchingComposer() {
			const [ sessionId, setSessionId ] = useState( 'session-1' );
			return (
				<>
					<Button onClick={ () => setSessionId( 'session-1' ) }>Session 1</Button>
					<Button onClick={ () => setSessionId( 'session-2' ) }>Session 2</Button>
					<Composer
						busy={ false }
						model={ DEFAULT_MODEL }
						sessionId={ sessionId }
						onSend={ vi.fn( async () => {} ) }
						onInterrupt={ vi.fn( async () => {} ) }
						entries={ [] }
					/>
				</>
			);
		}
		renderWithProviders( <SwitchingComposer /> );
		const input = await screen.findByRole( 'combobox' );
		setComposerText( input, 'Keep this draft for session one' );
		upload( 'notes.txt' );
		await screen.findByRole( 'listitem', { name: /^notes\.txt/ } );

		fireEvent.click( screen.getByRole( 'button', { name: 'Session 2' } ) );
		expect( composerText( screen.getByRole( 'combobox' ) ) ).toBe( '' );
		expect( screen.queryByRole( 'listitem' ) ).not.toBeInTheDocument();
		setComposerText( screen.getByRole( 'combobox' ), 'A different draft for session two' );

		fireEvent.click( screen.getByRole( 'button', { name: 'Session 1' } ) );
		expect( composerText( screen.getByRole( 'combobox' ) ) ).toBe(
			'Keep this draft for session one'
		);
		expect( screen.getByRole( 'listitem', { name: /^notes\.txt/ } ) ).toBeInTheDocument();
	} );

	it( 'attaches images pasted outside the textarea and focuses the composer', async () => {
		const { input } = await setup();

		expect( paste( document.body ).defaultPrevented ).toBe( true );
		expect(
			await screen.findByRole( 'listitem', { name: /^pasted-image\.png/ } )
		).toBeInTheDocument();
		expect( input ).toHaveFocus();
	} );

	it( 'ignores pastes inside open dialogs', async () => {
		await setup();
		const dialog = document.createElement( 'div' );
		dialog.setAttribute( 'role', 'dialog' );
		document.body.appendChild( dialog );

		expect( paste( dialog ).defaultPrevented ).toBe( false );
		expect( screen.queryByRole( 'listitem' ) ).not.toBeInTheDocument();
		dialog.remove();
	} );
} );

it( 'opens the new provider chat from its notification after dismissal', async () => {
	const connector = createFakeConnector( {}, { getAiSettings: async () => ANTHROPIC_KEY } );
	const empty = makeSession( { id: 'switched-unlisted' } );
	const pending = deferred< void >();
	connector.createSession.mockImplementationOnce( async () => {
		await pending.promise;
		return empty;
	} );
	const onSwitchSession = vi.fn();
	const { input } = await setup(
		{
			model: 'balanced',
			entries: [
				{
					type: 'custom',
					id: 'prompt',
					customType: 'studio.user_prompt',
					data: { text: 'Earlier turn' },
				} as SessionEntry,
			],
			ownerSiteId: 'site-1',
			onSwitchSession,
		},
		connector
	);
	setComposerText( input, 'Keep working on the footer' );
	fireEvent.click( await modelButton() );
	fireEvent.click( await screen.findByRole( 'menuitem', { name: /^Other models/ } ) );
	fireEvent.click( await screen.findByRole( 'menuitemradio', { name: /^Sonnet 5.6/ } ) );
	const dialog = within( await screen.findByRole( 'dialog', { name: /Start a new chat/ } ) );
	fireEvent.click( dialog.getByRole( 'button', { name: 'Start new chat' } ) );
	await waitFor( () => expect( connector.createSession ).toHaveBeenCalledOnce() );
	fireEvent.click( dialog.getByRole( 'button', { name: 'Close' } ) );
	await waitFor( () =>
		expect( screen.queryByRole( 'dialog', { name: /Start a new chat/ } ) ).not.toBeInTheDocument()
	);
	await act( async () => pending.resolve() );
	await waitFor( () =>
		expect( getComposerDraft( empty.id )?.text ).toBe( 'Keep working on the footer' )
	);
	expect( onSwitchSession ).not.toHaveBeenCalled();
	const notice = getVisibleToasts().find( ( item ) => item.action?.label === 'Open chat' );
	expect( notice ).toBeDefined();
	await act( async () => notice?.action?.onClick() );
	expect( onSwitchSession ).toHaveBeenCalledExactlyOnceWith( empty.id );
} );
