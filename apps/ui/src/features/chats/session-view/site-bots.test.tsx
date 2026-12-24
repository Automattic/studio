import { fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { composerText, setComposerText } from '@/test/composer-input';
import {
	aiSettings,
	createFakeConnector,
	makeSession,
	makeSite,
	TEST_USER,
} from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import { assistantTextEntry, promptEntry, turnClosedEntry } from '@/test/session-entries';

const ICON = 'data:image/png;base64,aWNvbg==';
const avatar = ( name: HTMLElement ) => name.querySelector( 'img' )?.getAttribute( 'src' );

const AGENTS = [
	{ id: 'ledger', name: 'Ledger', icon: ICON },
	{ id: 'editor', name: 'Editor' },
];
const LIVE = 'ssh:deploy@acme.test:/srv/www';

const chatOn = ( siteId: string, multiplayer: boolean ) => {
	const reply = assistantTextEntry( '' );
	if ( reply.type !== 'message' ) throw new Error( 'Expected a message entry' );
	const content = [
		{ type: 'text', text: 'Blue Heron.', agent: 'ledger' },
		{ type: 'text', text: 'Reminder drafted.', agent: 'editor' },
	];
	return createFakeConnector(
		{
			user: TEST_USER,
			preferences: { multiplayer },
			sites: [ makeSite( { id: 'local', running: true } ) ],
			sessions: [
				{
					summary: makeSession( { id: siteId, ownerSiteId: siteId } ),
					entries: [
						{
							type: 'custom',
							id: 'selection',
							parentId: null,
							timestamp: '2026-06-05T12:00:00.000Z',
							customType: 'studio.site_agent',
							data: { siteId, agentId: 'ledger' },
						},
						promptEntry( '@[Ledger](bot:ledger) @[Editor](bot:editor) who is due?' ),
						{ ...reply, message: { ...reply.message, provider: 'a2a', content } } as typeof reply,
						turnClosedEntry( 'success' ),
					],
				},
			],
		},
		{
			getSiteAgents: async () => AGENTS,
			getAiSettings: async () => aiSettings( 'wpcom', [ 'wpcom', 'ssh' ] ),
			listAccountSites: async ( provider ) =>
				provider === 'ssh'
					? [
							{
								id: 'deploy@acme.test:/srv/www',
								name: 'Acme',
								url: 'https://acme.test',
								contentDir: '/srv/www/wp-content',
								agents: AGENTS,
							},
					  ]
					: [],
		}
	);
};

it.each( [ LIVE, 'local' ] )(
	'mentions an agent of %s and credits each reply',
	async ( siteId ) => {
		renderApp( {
			connector: chatOn( siteId, true ),
			path: `/sessions/${ encodeURIComponent( siteId ) }`,
		} );
		expect( await screen.findByText( '@Ledger @Editor who is due?' ) ).toBeVisible();
		expect( ( await screen.findByText( 'Editor' ) ).firstElementChild ).toHaveAttribute(
			'data-initial',
			'E'
		);
		expect( avatar( screen.getAllByText( 'Ledger' )[ 0 ] ) ).toBe( ICON );
		// The menu says whose chat it is; a mention brings in another.
		const picker = await screen.findByRole( 'button', { name: 'Agent' } );
		await waitFor( () => expect( picker ).toHaveTextContent( 'Ledger' ) );
		expect( picker ).toBeDisabled();

		const input = await screen.findByRole( 'combobox' );
		setComposerText( input, '@edi' );
		fireEvent.click( await screen.findByRole( 'option', { name: /Editor/ } ) );
		expect( composerText( input ) ).toBe( '@[Editor](bot:editor) ' );
	}
);

it.each( [ LIVE, 'local' ] )(
	'switches the agent of %s with the menu while multiplayer is off',
	async ( siteId ) => {
		renderApp( {
			connector: chatOn( siteId, false ),
			path: `/sessions/${ encodeURIComponent( siteId ) }`,
		} );
		const picker = await screen.findByRole( 'button', { name: 'Agent' } );
		await waitFor( () => expect( picker ).toBeEnabled() );

		setComposerText( await screen.findByRole( 'combobox' ), '@edi' );
		expect( screen.queryByRole( 'option', { name: /Editor/ } ) ).not.toBeInTheDocument();
		// Replies already in the chat still say who wrote them.
		expect( screen.getByText( 'Editor' ) ).toBeVisible();
		expect( screen.getByText( 'Editor' ).childElementCount ).toBe( 0 );
	}
);
