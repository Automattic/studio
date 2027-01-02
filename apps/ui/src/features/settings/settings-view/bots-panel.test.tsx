import { getLiveSiteToolPolicy } from '@studio/common/sites/bot-tools';
import { STUDIO_BOT } from '@studio/common/sites/bots';
import { RemoteSiteError } from '@studio/providers';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { getVisibleToasts } from '@/data/app-messages';
import { useSiteMembers } from '@/data/queries/use-site-members';
import { createFakeConnector, makeSession, makeSite, TEST_USER } from '@/test/fake-connector';
import { renderWithProviders } from '@/test/render';
import { AutomationsPanel } from './automations-panel';
import { BotsPanel } from './bots-panel';
import { SkillsPanel } from './skills-panel';
import type { Automation, AutomationChange, OrganizationBot, SyncSite } from '@/data/core';
import type { SiteAutomation } from '@studio/providers';

const type = ( label: string, value: string ) =>
	fireEvent.change( screen.getByLabelText( label ), { target: { value } } );
const click = ( name: string ) =>
	fireEvent.click( within( screen.getByRole( 'dialog' ) ).getByRole( 'button', { name } ) );

const LIVE_SITE = {
	id: 123,
	name: 'Franklin Works',
	url: 'https://franklin.example.com',
	syncSupport: 'syncable',
	hostingFeatures: true,
};

it( 'saves shared picks and a private skill from the bot dialog', async () => {
	const saveOrganizationBot = vi.fn( async () => [ STUDIO_BOT ] );
	const connector = createFakeConnector(
		{ user: TEST_USER },
		{
			getOrganizationBots: async () => [
				STUDIO_BOT,
				{ id: 'ledger', name: 'Ledger', sharedSkills: [ 'retired-skill' ] },
			],
			getGlobalSkills: async () => [
				{
					id: 'newsletter',
					displayName: 'newsletter',
					description: 'Writes it.',
					source: 'studio',
					enabled: true,
					linked: false,
					directory: '/skills/newsletter',
				},
			],
			saveOrganizationBot,
		}
	);
	renderWithProviders( <BotsPanel />, { connector } );
	fireEvent.click( await screen.findByRole( 'button', { name: 'Actions for Ledger' } ) );
	fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Edit' } ) );
	expect( screen.queryByRole( 'searchbox', { name: 'Search skills' } ) ).not.toBeInTheDocument();
	click( 'Skills 1 skill' );
	expect( await screen.findByText( 'Unavailable' ) ).toBeVisible();
	fireEvent.click( screen.getByRole( 'checkbox', { name: 'annotate' } ) );
	type( 'Search skills', 'news' );
	fireEvent.click( screen.getByRole( 'checkbox', { name: 'newsletter' } ) );
	click( 'Add skill' );
	type( 'Skill name', 'Check invoices' );
	type( 'Description', 'Check for unpaid invoices.' );
	type( 'Instructions', 'Read the ledger.' );
	click( 'Add skill' );
	click( 'Done' );
	expect( screen.getByRole( 'button', { name: 'Skills 4 skills' } ) ).toHaveFocus();
	click( 'Save' );
	await waitFor( () =>
		expect( saveOrganizationBot ).toHaveBeenCalledWith(
			expect.objectContaining( {
				id: 'ledger',
				sharedSkills: [ 'retired-skill', 'annotate', 'newsletter' ],
				ownSkillChanges: {
					save: [
						{
							name: 'check-invoices',
							description: 'Check for unpaid invoices.',
							instructions: 'Read the ledger.',
						},
					],
					remove: [],
				},
			} )
		)
	);
} );

it( 'shows who uses each skill, and leaves WordPress Studio every skill until some are picked', async () => {
	let bots: OrganizationBot[] = [
		STUDIO_BOT,
		{ id: 'writer', name: 'Writer', sharedSkills: [ 'newsletter' ] },
	];
	const saveOrganizationBot = vi.fn(
		async ( change ) =>
			( bots = bots.map( ( bot ) => ( bot.id === change.id ? { ...bot, ...change } : bot ) ) )
	);
	const skill = ( id: string, enabled = true ) => ( {
		id,
		displayName: id,
		description: `Use ${ id }.`,
		enabled,
		source: 'studio' as const,
		directory: `/skills/${ id }`,
	} );
	const connector = createFakeConnector(
		{ user: TEST_USER },
		{
			getOrganizationBots: async () => bots,
			saveOrganizationBot,
			getGlobalSkills: async () => [
				skill( 'newsletter' ),
				skill( 'proofread' ),
				skill( 'old', false ),
			],
		}
	);
	connector.capabilities.globalSkills = true;
	renderWithProviders(
		<>
			<BotsPanel />
			<SkillsPanel forBots />
		</>,
		{ connector }
	);
	expect( await screen.findByText( 'Used by WordPress Studio, Writer' ) ).toBeVisible();
	expect( screen.getByText( 'Used by WordPress Studio' ) ).toBeVisible();
	expect( screen.getByRole( 'button', { name: 'Turn on old' } ) ).toBeVisible();
	expect( screen.queryByRole( 'switch' ) ).not.toBeInTheDocument();

	const edit = async () => {
		fireEvent.click( screen.getByRole( 'button', { name: 'Actions for WordPress Studio' } ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Edit' } ) );
	};
	await edit();
	click( 'Save' );
	await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
	expect( saveOrganizationBot.mock.lastCall?.[ 0 ].sharedSkills ).toBeUndefined();

	await edit();
	click( 'Skills All' );
	fireEvent.click( await screen.findByRole( 'checkbox', { name: 'proofread' } ) );
	click( 'Done' );
	click( 'Save' );
	expect( await screen.findByText( 'Not used by any bot' ) ).toBeVisible();
	expect( saveOrganizationBot.mock.lastCall?.[ 0 ].sharedSkills ).toEqual( [ 'newsletter' ] );
} );

it( 'adds, changes and deletes a bot', async () => {
	let bots: OrganizationBot[] = [ { ...STUDIO_BOT, answers: 'always' } ];
	const picture = 'data:image/png;base64,aWNvbg==';
	const readPolicy = { mode: 'allow', tools: [], categories: [ 'studio-own', 'studio-read' ] };
	const connector = createFakeConnector(
		{
			user: TEST_USER,
			sites: [
				makeSite( { id: 'shop', name: 'Shop', running: true } ),
				makeSite( { id: 'blog', name: 'Blog' } ),
			],
		},
		{
			getOrganizationBots: async () => bots,
			getSiteAbilities: async () => [
				{
					name: 'shop/refund-order',
					label: 'Refund an order',
					description: 'Gives the money back.',
					category: 'Orders',
				},
			],
			saveOrganizationBot: async ( change ) => {
				if ( 'answers' in change ) {
					return ( bots = bots.map( ( bot ) =>
						bot.id === change.id ? { ...bot, ...change } : bot
					) );
				}
				if ( 'responsePolicy' in change ) {
					return ( bots = bots.map( ( bot ) =>
						bot.id === change.id ? { ...bot, responsePolicy: change.responsePolicy ?? {} } : bot
					) );
				}
				if ( 'app' in change ) return bots;
				if ( ! ( 'name' in change ) ) {
					return ( bots = bots.map( ( bot ) =>
						bot.id === change.id ? { ...bot, provider: change.provider, model: change.model } : bot
					) );
				}
				const { id, name, job, sites, provider, model, icon, tools } = change;
				const saved = bots.find( ( bot ) => bot.id === id )?.toolPolicy;
				const toolPolicy = Array.isArray( tools )
					? { mode: 'allow', tools, categories: [] }
					: tools
					? { all: undefined, read: readPolicy, chat: undefined }[ tools ]
					: saved;
				bots = id
					? bots.map( ( bot ) =>
							bot.id === id
								? { ...bot, name, job, sites, provider, model, toolPolicy, icon: icon ?? bot.icon }
								: bot
					  )
					: [ ...bots, { id: 'ledger', name, job, sites, icon, answers: 'mention' } ];
				return bots;
			},
			deleteOrganizationBot: async ( id ) => ( bots = bots.filter( ( bot ) => bot.id !== id ) ),
		}
	);
	renderWithProviders( <BotsPanel />, { connector } );
	const add = await screen.findByRole( 'button', { name: 'Add bot' } );
	await waitFor( () => expect( add ).toBeEnabled() );

	const studioRow = screen.getByText( STUDIO_BOT.name ).closest( '[data-settings-row]' );
	expect( studioRow?.querySelector( 'img' ) ).toHaveAttribute( 'src', STUDIO_BOT.icon );

	// Alone, WordPress Studio's own agent has only its model to change.
	expect( screen.getByRole( 'button', { name: 'Actions for WordPress Studio' } ) ).toBeVisible();
	expect( screen.queryByRole( 'combobox' ) ).not.toBeInTheDocument();

	fireEvent.click( add );
	click( 'Add bot' );
	expect( screen.getByLabelText( 'Name' ) ).toHaveAccessibleDescription( 'Enter a name' );
	expect( screen.getByLabelText( 'What should it do?' ) ).toHaveAccessibleDescription(
		'Say what it should do'
	);
	type( 'What should it do?', 'Track payments.' );
	type( 'Name', 'wordpress studio' );
	expect( screen.getByText( 'Another bot has this name' ) ).toBeVisible();
	type( 'Name', 'Ledger' );
	expect( screen.queryByRole( 'button', { name: 'Remove' } ) ).not.toBeInTheDocument();
	const decode = vi.fn( async () => ( { width: 200, height: 100, close: vi.fn() } ) );
	vi.stubGlobal( 'createImageBitmap', decode );
	const drawImage = vi.fn();
	using _context = vi
		.spyOn( HTMLCanvasElement.prototype, 'getContext' )
		.mockReturnValue( { drawImage } as never );
	using _encode = vi.spyOn( HTMLCanvasElement.prototype, 'toDataURL' ).mockReturnValue( picture );
	try {
		const input = screen.getByLabelText( 'Choose bot picture', { selector: 'input' } );
		const picker = vi.fn();
		input.addEventListener( 'click', picker );
		click( 'Choose bot picture' );
		expect( picker ).toHaveBeenCalledOnce();
		await userEvent.upload( input, new File( [ 'photo' ], 'photo.jpg', { type: 'image/jpeg' } ) );
		const preview = await screen.findByRole( 'button', { name: 'Change bot picture' } );
		expect( preview.querySelector( 'img' ) ).toHaveAttribute( 'src', picture );
		expect( drawImage ).toHaveBeenCalledWith( expect.anything(), 50, 0, 100, 100, 0, 0, 64, 64 );
	} finally {
		vi.unstubAllGlobals();
	}
	click( 'Add bot' );
	await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
	const ledgerRow = screen.getByText( 'Track payments.' ).closest( '[data-settings-row]' );
	expect( ledgerRow?.querySelector( 'img' ) ).toHaveAttribute( 'src', picture );

	const choose = async ( action: string, bot = 'Ledger' ) => {
		fireEvent.click( screen.getByRole( 'button', { name: `Actions for ${ bot }` } ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: action } ) );
	};
	await choose( 'Edit', 'WordPress Studio' );
	await userEvent.click( screen.getByRole( 'combobox', { name: 'Model' } ) );
	await userEvent.click( await screen.findByRole( 'option', { name: 'Fast' } ) );
	click( 'Save' );
	await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
	expect( bots[ 0 ] ).toMatchObject( { answers: 'always', provider: 'wpcom', model: 'fast' } );

	await choose( 'Edit' );
	expect(
		screen.getByRole( 'button', { name: 'Change bot picture' } ).querySelector( 'img' )
	).toHaveAttribute( 'src', picture );
	click( 'Remove' );
	expect(
		screen.getByRole( 'button', { name: 'Choose bot picture' } ).querySelector( '[data-initial]' )
	).toHaveAttribute( 'data-initial', 'L' );
	type( 'What should it do?', 'Send reminders.' );
	await userEvent.click( screen.getByRole( 'checkbox', { name: 'All sites' } ) );
	click( 'Save' );
	expect( screen.getByRole( 'group', { name: 'Sites' } ) ).toHaveAccessibleDescription(
		/Choose at least one site/
	);
	await userEvent.click( screen.getByRole( 'checkbox', { name: 'Shop' } ) );
	await userEvent.click( screen.getByRole( 'combobox', { name: 'Tools' } ) );
	await userEvent.click( await screen.findByRole( 'option', { name: 'Read-only' } ) );
	await userEvent.click( screen.getByRole( 'combobox', { name: 'Model' } ) );
	await userEvent.click( await screen.findByRole( 'option', { name: 'Fast' } ) );
	click( 'Save' );
	await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
	const editedRow = screen.getByText( 'Send reminders.' ).closest( '[data-settings-row]' );
	expect( editedRow?.querySelector( '[data-initial]' ) ).toHaveAttribute( 'data-initial', 'L' );
	expect( screen.getByText( 'Only on Shop' ) ).toBeVisible();
	expect( bots[ 1 ] ).toMatchObject( {
		provider: 'wpcom',
		model: 'fast',
		toolPolicy: readPolicy,
	} );
	await choose( 'Edit' );
	expect( screen.getByRole( 'combobox', { name: 'Tools' } ) ).toHaveTextContent( 'Read-only' );

	// Picking starts from what the bot has now, and a save changes only what was touched.
	await userEvent.click( screen.getByRole( 'combobox', { name: 'Tools' } ) );
	await userEvent.click( await screen.findByRole( 'option', { name: 'Custom' } ) );
	expect( screen.getByRole( 'checkbox', { name: 'Read and search files' } ) ).toBeChecked();
	const commands = screen.getByRole( 'checkbox', { name: 'Run commands on this computer' } );
	expect( commands ).not.toBeChecked();
	await userEvent.click( commands );
	expect( screen.getByText( /can do anything on this computer/ ) ).toBeVisible();
	await userEvent.click( commands );
	// WordPress Studio's own tools are off until picked.
	expect(
		screen.getByRole( 'checkbox', { name: 'See your sites and previews' } )
	).not.toBeChecked();
	await userEvent.click( screen.getByRole( 'checkbox', { name: 'Push to a live site' } ) );
	const search = screen.getByRole( 'searchbox', { name: 'Search tools' } );
	await userEvent.type( search, 'money' );
	await userEvent.click( await screen.findByRole( 'checkbox', { name: /Refund an order/ } ) );
	await userEvent.clear( search );
	await userEvent.type( search, 'files' );
	expect( screen.queryByRole( 'checkbox', { name: 'Look at pages' } ) ).not.toBeInTheDocument();
	await userEvent.click( screen.getByRole( 'checkbox', { name: 'Read and search files' } ) );
	click( 'Save' );
	await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
	const { tools: picked } = bots[ 1 ].toolPolicy as { tools: string[] };
	expect( picked ).toContain( 'take_screenshot:read' );
	expect( picked ).toContain( 'shop/refund-order' );
	expect( picked ).toContain( 'site_push' );
	expect( picked ).not.toContain( 'site_list' );
	expect( picked ).not.toContain( 'Read' );
	expect( picked ).not.toContain( 'Bash' );
	await choose( 'Edit' );
	expect( screen.getByRole( 'combobox', { name: 'Tools' } ) ).toHaveTextContent( 'Custom' );
	click( 'Save' );
	await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
	expect( bots[ 1 ].toolPolicy ).toMatchObject( { tools: picked } );

	await userEvent.click( screen.getByRole( 'combobox', { name: 'When Ledger answers' } ) );
	await userEvent.click( await screen.findByRole( 'option', { name: 'Every message' } ) );
	await waitFor( () => expect( bots[ 1 ].answers ).toBe( 'always' ) );

	await userEvent.click( screen.getByRole( 'combobox', { name: 'When Ledger answers' } ) );
	await userEvent.click( await screen.findByRole( 'option', { name: 'When it fits a rule' } ) );
	type( 'Which messages should it answer?', 'Questions about payments.' );
	click( 'Save' );
	await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
	expect( bots[ 1 ] ).toMatchObject( { answers: 'rule', rule: 'Questions about payments.' } );

	await choose( 'Delete' );
	fireEvent.click(
		within( await screen.findByRole( 'alertdialog' ) ).getByRole( 'button', { name: 'Delete' } )
	);
	await waitFor( () => expect( screen.queryByText( 'Send reminders.' ) ).not.toBeInTheDocument() );
} );

it( 'sets the bots up with the first one, and keeps what was typed when that fails', async () => {
	let fail = ( _error: Error ) => {};
	const studio = { id: 'studio', name: 'WordPress Studio' };
	const connector = createFakeConnector(
		{ user: TEST_USER },
		{
			getOrganizationBots: async () => [ studio ],
			saveOrganizationBot: vi
				.fn()
				.mockReturnValueOnce( new Promise( ( _, reject ) => ( fail = reject ) ) )
				.mockImplementation( async ( { name, job } ) => [
					{ ...studio, answers: 'always' },
					{ id: 'ledger', name, job, answers: 'mention' },
				] ),
		}
	);
	renderWithProviders( <BotsPanel />, { connector } );
	const add = await screen.findByRole( 'button', { name: 'Add bot' } );
	await waitFor( () => expect( add ).toBeEnabled() );
	fireEvent.click( add );
	type( 'Name', 'Ledger' );
	type( 'What should it do?', 'Track payments.' );
	click( 'Add bot' );
	expect( await screen.findByText( /can take a minute/ ) ).toBeVisible();

	fail( new Error( 'fetch failed' ) );
	expect( await screen.findByText( 'Couldn’t save bot' ) ).toBeVisible();
	expect( screen.getByText( 'Couldn’t connect' ) ).toBeVisible();
	expect( screen.queryByText( /can take a minute/ ) ).not.toBeInTheDocument();
	click( 'Add bot' );
	await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
	expect( screen.getByText( 'Track payments.' ) ).toBeVisible();
} );

it( 'reports a save that fails after its dialog was closed', async () => {
	let fail = ( _error: Error ) => {};
	const connector = createFakeConnector(
		{ user: TEST_USER },
		{
			getOrganizationBots: async () => [ { id: 'studio', name: 'WordPress Studio' } ],
			saveOrganizationBot: () => new Promise( ( _, reject ) => ( fail = reject ) ),
		}
	);
	renderWithProviders( <BotsPanel />, { connector } );
	const add = await screen.findByRole( 'button', { name: 'Add bot' } );
	await waitFor( () => expect( add ).toBeEnabled() );
	fireEvent.click( add );
	type( 'Name', 'Ledger' );
	type( 'What should it do?', 'Track payments.' );
	click( 'Add bot' );
	await screen.findByText( /can take a minute/ );
	await userEvent.keyboard( '{Escape}' );
	await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
	// The panel says it's still saving, and takes no second change meanwhile.
	expect( screen.getByRole( 'status' ) ).toHaveTextContent( /Saving your changes/ );
	expect( add ).toHaveAttribute( 'aria-disabled', 'true' );
	fail( new Error( 'fetch failed' ) );
	await waitFor( () =>
		expect( getVisibleToasts() ).toMatchObject( [
			{ title: 'Couldn’t save bot', description: 'Couldn’t connect' },
		] )
	);
} );

it( 'lists the bots that live on each live site', async () => {
	const connector = createFakeConnector(
		{ user: TEST_USER, preferences: { multiplayer: true } },
		{
			listAccountSites: async ( provider ) =>
				provider === 'wpcom'
					? ( [
							{ ...LIVE_SITE, agents: [ { id: 'site-agent', name: 'Franklin Jr.' } ] },
					  ] as SyncSite[] )
					: [],
			listConversationAgents: async () => [
				{ id: 'franklin', name: 'Franklin Jr.' },
				{ id: 'ledger', name: 'Ledger' },
			],
		}
	);
	renderWithProviders( <BotsPanel />, { connector } );
	expect( await screen.findByText( 'Ledger' ) ).toBeVisible();
	expect( screen.getByText( 'Franklin Jr.' ) ).toBeVisible();
	expect( screen.getAllByText( 'Franklin Works' ) ).toHaveLength( 2 );
} );

it( 'adds a bot directly to a live site without the local fields', async () => {
	const agents = [ { id: 'site-agent', name: 'Franklin' } ];
	const saveOrganizationBot = vi.fn( async () => [ STUDIO_BOT ] );
	let refuse = ( _error: Error ) => {};
	const runSitesAction = vi
		.fn( async ( _provider: string, _action: string, _input?: unknown ) => {
			agents.push( { id: 'ledger', name: 'Ledger' } );
			return { success: true };
		} )
		.mockImplementationOnce( () => new Promise( ( _, reject ) => ( refuse = reject ) ) );
	const connector = createFakeConnector(
		{ user: TEST_USER, preferences: { multiplayer: true } },
		{
			getOrganizationBots: async () => [ STUDIO_BOT, { id: 'ledger', name: 'Ledger' } ],
			listAccountSites: async ( provider ) =>
				provider === 'wpcom' ? ( [ { ...LIVE_SITE, agents: [ ...agents ] } ] as SyncSite[] ) : [],
			listConversationAgents: async () => [ ...agents ],
			saveOrganizationBot,
			runSitesAction: async ( ...args ) =>
				args[ 1 ] === 'organizationMembers'
					? { canUpdate: false, members: [] }
					: runSitesAction( ...args ),
		}
	);
	renderWithProviders( <BotsPanel />, { connector } );
	await screen.findByRole( 'button', { name: 'Actions for Franklin' } );
	fireEvent.click( screen.getByRole( 'button', { name: 'Add bot' } ) );
	const dialog = within( screen.getByRole( 'dialog', { name: 'Add bot' } ) );
	const livesOn = dialog.getByRole( 'combobox', { name: 'Lives on' } );
	expect( livesOn ).toHaveTextContent( 'This computer' );
	type( 'Name', 'Franklin' );
	type( 'What should it do?', 'Track payments.' );
	await userEvent.click( livesOn );
	await userEvent.click( await screen.findByRole( 'option', { name: 'Franklin Works' } ) );
	expect( dialog.queryByRole( 'button', { name: 'Choose bot picture' } ) ).not.toBeInTheDocument();
	expect( dialog.queryByRole( 'combobox', { name: 'Model' } ) ).not.toBeInTheDocument();
	expect( dialog.queryByRole( 'combobox', { name: 'Tools' } ) ).not.toBeInTheDocument();
	expect( dialog.queryByRole( 'button', { name: /^Skills/ } ) ).not.toBeInTheDocument();
	expect( dialog.queryByRole( 'group', { name: 'Sites' } ) ).not.toBeInTheDocument();
	click( 'Add bot' );
	expect( dialog.getByText( 'Another bot has this name' ) ).toBeVisible();
	expect( runSitesAction ).not.toHaveBeenCalled();

	type( 'Name', 'Ledger' );
	click( 'Add bot' );
	await waitFor( () => expect( dialog.getByRole( 'textbox', { name: 'Name' } ) ).toBeDisabled() );
	expect( livesOn ).toBeDisabled();
	expect( dialog.getByRole( 'button', { name: 'Add bot' } ) ).toHaveAttribute(
		'aria-disabled',
		'true'
	);
	refuse( new RemoteSiteError( 'The site didn’t complete the request.' ) );
	expect( await dialog.findByText( 'Couldn’t add bot' ) ).toBeVisible();
	click( 'Add bot' );
	await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
	expect( runSitesAction ).toHaveBeenCalledWith( 'wpcom', 'createBot', {
		site: '123',
		name: 'Ledger',
		job: 'Track payments.',
	} );
	expect( saveOrganizationBot ).not.toHaveBeenCalled();
	await waitFor( () =>
		expect( screen.getAllByRole( 'button', { name: 'Actions for Ledger' } ) ).toHaveLength( 2 )
	);
	expect( getVisibleToasts() ).toContainEqual(
		expect.objectContaining( { title: 'Ledger now lives on Franklin Works' } )
	);
} );

it( 'edits a live bot’s job and skills, and refreshes its name', async () => {
	const agents = [
		{ id: 'ledger', name: 'Ledger' },
		{ id: 'helper', name: 'Helper' },
	];
	let refuseSave = true;
	const runSitesAction = vi.fn( async ( _provider, action, _input?: unknown ) => {
		if ( action === 'readBot' )
			return {
				job: '',
				ownSkills: [],
				shared: [
					{ name: 'reports', description: 'Writes reports.', picked: false, available: true },
				],
			};
		if ( action === 'updateBot' ) {
			if ( refuseSave ) {
				refuseSave = false;
				throw new RemoteSiteError( 'The site didn’t complete the request.' );
			}
			agents[ 0 ].name = 'Bookkeeper';
		}
		return { success: true };
	} );
	const connector = createFakeConnector(
		{ user: TEST_USER, preferences: { multiplayer: true } },
		{
			listAccountSites: async ( provider ) =>
				provider === 'wpcom' ? ( [ { ...LIVE_SITE, agents: [ ...agents ] } ] as SyncSite[] ) : [],
			listConversationAgents: async () => agents.map( ( agent ) => ( { ...agent } ) ),
			runSitesAction: async ( ...args ) =>
				args[ 1 ] === 'organizationMembers'
					? { canUpdate: false, members: [] }
					: runSitesAction( ...args ),
		}
	);
	renderWithProviders( <BotsPanel />, { connector } );
	fireEvent.click( await screen.findByRole( 'button', { name: 'Actions for Ledger' } ) );
	fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Edit' } ) );
	await waitFor( () => expect( screen.getByRole( 'textbox', { name: 'Name' } ) ).toHaveFocus() );
	type( 'Name', 'Helper' );
	click( 'Save' );
	expect( screen.getByText( 'Another bot has this name' ) ).toBeVisible();
	expect( runSitesAction ).toHaveBeenCalledTimes( 1 );
	type( 'Name', 'Bookkeeper' );
	type( 'What should it do?', 'Track payments.' );
	click( 'Skills None' );
	const siteSkills = within( screen.getByRole( 'group', { name: 'The site’s skills' } ) );
	fireEvent.click( siteSkills.getByRole( 'checkbox', { name: 'reports' } ) );
	click( 'Add skill' );
	type( 'Skill name', 'Check invoices' );
	type( 'Description', 'Checks invoices.' );
	type( 'Instructions', 'Read the ledger.' );
	click( 'Add skill' );
	click( 'Done' );
	click( 'Save' );
	expect( await screen.findByText( 'Couldn’t save bot' ) ).toBeVisible();
	expect( screen.getByText( 'The site didn’t complete the request.' ) ).toBeVisible();
	click( 'Save' );
	await waitFor( () =>
		expect( screen.getByRole( 'button', { name: 'Actions for Bookkeeper' } ) ).toHaveFocus()
	);
	expect( runSitesAction.mock.calls[ 2 ] ).toEqual( runSitesAction.mock.calls[ 1 ] );
	expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument();
	expect( runSitesAction ).toHaveBeenLastCalledWith( 'wpcom', 'updateBot', {
		site: '123',
		agent: 'ledger',
		changes: JSON.stringify( {
			name: 'Bookkeeper',
			job: 'Track payments.',
			sharedSkills: [ 'reports' ],
			ownSkills: {
				save: [
					{
						name: 'check-invoices',
						description: 'Checks invoices.',
						instructions: 'Read the ledger.',
					},
				],
				remove: [],
			},
		} ),
	} );
} );

it( 'keeps a refused live bot deletion open, then removes the bot on retry', async () => {
	const accountAgents = [ { id: 'ledger', name: 'Ledger' } ];
	let agents = accountAgents;
	let refuse = ( _error: Error ) => {};
	const runSitesAction = vi
		.fn( async ( _provider: string, _action: string, _input?: unknown ) => {
			agents = [];
			return { success: true };
		} )
		.mockImplementationOnce( () => new Promise( ( _, reject ) => ( refuse = reject ) ) );
	const connector = createFakeConnector(
		{ user: TEST_USER, preferences: { multiplayer: true } },
		{
			listAccountSites: async ( provider ) =>
				provider === 'wpcom' ? ( [ { ...LIVE_SITE, agents: accountAgents } ] as SyncSite[] ) : [],
			listConversationAgents: async () => agents,
			runSitesAction: async ( ...args ) =>
				args[ 1 ] === 'organizationMembers'
					? { canUpdate: false, members: [] }
					: runSitesAction( ...args ),
		}
	);
	renderWithProviders( <BotsPanel />, { connector } );
	const actions = await screen.findByRole( 'button', { name: 'Actions for Ledger' } );
	await userEvent.click( actions );
	await userEvent.click( await screen.findByRole( 'menuitem', { name: 'Delete' } ) );
	const confirmation = within(
		await screen.findByRole( 'alertdialog', { name: 'Delete Ledger?' } )
	);
	expect( confirmation.getByText( /pauses its automations/ ) ).toBeVisible();
	await waitFor( () =>
		expect( confirmation.getByRole( 'button', { name: 'Cancel' } ) ).toHaveFocus()
	);
	const remove = confirmation.getByRole( 'button', { name: 'Delete' } );
	await userEvent.click( remove );
	expect( remove ).toHaveAttribute( 'aria-disabled', 'true' );
	await userEvent.click( remove );
	expect( runSitesAction ).toHaveBeenCalledTimes( 1 );
	const refusal = 'Your WordPress account can’t do this on the site.';
	refuse( new RemoteSiteError( refusal, 'site_bot_delete' ) );
	expect( await confirmation.findByText( refusal ) ).toBeVisible();
	expect( actions ).toBeInTheDocument();
	await userEvent.click( remove );
	expect( runSitesAction ).toHaveBeenCalledTimes( 2 );
	expect( runSitesAction ).toHaveBeenLastCalledWith( 'wpcom', 'deleteBot', {
		site: '123',
		agent: 'ledger',
	} );
	await waitFor( () => expect( actions ).not.toBeInTheDocument() );
	expect( screen.queryByRole( 'alertdialog' ) ).not.toBeInTheDocument();
	await waitFor( () => expect( screen.getByRole( 'button', { name: 'Add bot' } ) ).toHaveFocus() );
} );

function liveBotAccessFixture( refuseRemoval = false ) {
	const avatar = 'https://franklin.example.com/dana.png';
	let people = [
		{ id: '1', allBots: false },
		{ id: '2', allBots: true },
		{ id: '9', allBots: false },
	];
	const runSitesAction = vi.fn( async ( _provider, action, input ) => {
		switch ( action ) {
			case 'members':
				return { members: [], canUpdate: false };
			case 'listAgentUsers':
				return { people };
			case 'organizationMembers':
				return {
					canUpdate: false,
					members: [
						{ id: '1', type: 'person', name: 'Dana', avatar },
						{ id: '2', type: 'person', name: 'Lee' },
						{ id: '3', type: 'person', name: 'Riley' },
						{ id: '4', type: 'person', name: 'Jules' },
						{ id: 'bot', type: 'bot', name: 'Not a person' },
					],
				};
			case 'grantAgentAccess':
				people = [ ...people, { id: input.user_id, allBots: false } ];
				return { success: true };
			case 'revokeAgentAccess':
				if ( refuseRemoval )
					throw new RemoteSiteError( 'You can’t remove the bot’s last admin.', 'site_members' );
				people = people.filter( ( { id } ) => id !== input.user_id );
				return { success: true };
		}
	} );
	const connector = createFakeConnector(
		{ user: TEST_USER, preferences: { multiplayer: true } },
		{
			listAccountSites: async ( provider ) =>
				provider === 'wpcom'
					? ( [ { ...LIVE_SITE, agents: [ { id: 'ledger', name: 'Ledger' } ] } ] as SyncSite[] )
					: [],
			listConversationAgents: async () => [ { id: 'ledger', name: 'Ledger' } ],
			runSitesAction,
		}
	);
	return { connector, runSitesAction, avatar };
}

async function showBotAccess() {
	fireEvent.click( await screen.findByRole( 'button', { name: 'Actions for Ledger' } ) );
	fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Who can chat' } ) );
	return within( await screen.findByRole( 'dialog', { name: 'Who can chat with Ledger' } ) );
}

it( 'reads live-bot access on open and refreshes it after adding and removing people', async () => {
	const { connector, runSitesAction, avatar } = liveBotAccessFixture();
	const memberReads = () =>
		runSitesAction.mock.calls.filter( ( [ , action ] ) => action === 'members' );
	function ChannelMembersQuery() {
		useSiteMembers(
			makeSite( {
				id: 'wpcom:123',
				liveRemote: { provider: 'wpcom', site: LIVE_SITE as SyncSite },
			} ),
			'chat',
			'42'
		);
		return null;
	}
	renderWithProviders(
		<>
			<BotsPanel />
			<ChannelMembersQuery />
		</>,
		{ connector }
	);
	await screen.findByRole( 'button', { name: 'Actions for Ledger' } );
	expect( memberReads() ).toHaveLength( 1 );
	const dialog = await showBotAccess();
	expect( dialog.getByText( 'Site admins can always chat with this bot.' ) ).toBeVisible();
	const dana = await dialog.findByText( 'Dana' );
	expect( dana.querySelector( 'img' ) ).toHaveAttribute( 'src', avatar );
	expect( dialog.getByText( 'Can chat with every bot' ).closest( 'li' ) ).toHaveTextContent(
		'Lee'
	);
	expect( dialog.queryByRole( 'button', { name: 'Remove Lee' } ) ).not.toBeInTheDocument();
	expect( dialog.getByRole( 'button', { name: 'Remove Unknown person' } ) ).toBeVisible();
	fireEvent.click( dialog.getByRole( 'button', { name: 'Add' } ) );
	expect( dialog.getByRole( 'checkbox', { name: 'Riley' } ) ).toBeVisible();
	for ( const name of [ 'Dana', 'Lee', 'Not a person' ] ) {
		expect( dialog.queryByRole( 'checkbox', { name } ) ).not.toBeInTheDocument();
	}
	type( 'Search people', 'ril' );
	expect( dialog.queryByRole( 'checkbox', { name: 'Jules' } ) ).not.toBeInTheDocument();
	await userEvent.click( dialog.getByRole( 'checkbox', { name: 'Riley' } ) );
	fireEvent.click( dialog.getByRole( 'button', { name: 'Add' } ) );
	expect( await dialog.findByRole( 'button', { name: 'Remove Riley' } ) ).toBeVisible();
	expect( runSitesAction ).toHaveBeenCalledWith( 'wpcom', 'grantAgentAccess', {
		site: '123',
		agent: 'ledger',
		user_id: '3',
	} );

	fireEvent.click( dialog.getByRole( 'button', { name: 'Remove Unknown person' } ) );
	const confirmation = within(
		await screen.findByRole( 'alertdialog', { name: 'Remove Unknown person?' } )
	);
	expect( confirmation.getByText( /stay in their channels/ ) ).toBeVisible();
	fireEvent.click( confirmation.getByRole( 'button', { name: 'Remove' } ) );
	await waitFor( () => expect( dialog.queryByText( 'Unknown person' ) ).not.toBeInTheDocument() );
	expect( runSitesAction ).toHaveBeenCalledWith( 'wpcom', 'revokeAgentAccess', {
		site: '123',
		agent: 'ledger',
		user_id: '9',
	} );
	expect(
		runSitesAction.mock.calls
			.map( ( [ , action ] ) => action )
			.filter( ( action ) => action === 'listAgentUsers' )
	).toHaveLength( 3 );
	expect( memberReads() ).toHaveLength( 3 );
} );

it( 'explains a refused removal without changing or reloading the list', async () => {
	const { connector, runSitesAction } = liveBotAccessFixture( true );
	renderWithProviders( <BotsPanel />, { connector } );
	const dialog = await showBotAccess();
	fireEvent.click( await dialog.findByRole( 'button', { name: 'Remove Dana' } ) );
	const confirmation = within( await screen.findByRole( 'alertdialog', { name: 'Remove Dana?' } ) );
	fireEvent.click( confirmation.getByRole( 'button', { name: 'Remove' } ) );
	expect( await confirmation.findByText( 'You can’t remove the bot’s last admin.' ) ).toBeVisible();
	fireEvent.click( confirmation.getByRole( 'button', { name: 'Cancel' } ) );
	expect( await dialog.findByRole( 'button', { name: 'Remove Dana' } ) ).toBeVisible();
	expect(
		runSitesAction.mock.calls
			.map( ( [ , action ] ) => action )
			.filter( ( action ) => action === 'listAgentUsers' )
	).toHaveLength( 1 );
} );

it( 'shows and changes the tools of a bot on a live site', async () => {
	// Saved by a move from this computer, with a tool this version doesn't list.
	let policy: unknown = {
		mode: 'allow',
		tools: [ 'read', 'grep', 'find', 'ls', 'shop/refund' ],
		categories: [],
	};
	const refusal = 'Your WordPress account can’t do this on the site.';
	const runSitesAction = vi.fn( async ( _provider, action, input ) => {
		if ( action === 'setBotTools' ) {
			if ( runSitesAction.mock.calls.filter( ( [ , name ] ) => name === action ).length === 1 )
				throw new RemoteSiteError( refusal, 'site_bot_tools' );
			policy = JSON.parse( input.policy );
		}
		return { policy };
	} );
	const connector = createFakeConnector(
		{ user: TEST_USER, preferences: { multiplayer: true } },
		{
			listAccountSites: async ( provider ) =>
				provider === 'wpcom'
					? ( [ { ...LIVE_SITE, agents: [ { id: 'ledger', name: 'Ledger' } ] } ] as SyncSite[] )
					: [],
			listConversationAgents: async () => [ { id: 'ledger', name: 'Ledger' } ],
			runSitesAction,
		}
	);
	renderWithProviders( <BotsPanel />, { connector } );
	const open = async () => {
		fireEvent.click( await screen.findByRole( 'button', { name: 'Actions for Ledger' } ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Tools' } ) );
		return within( await screen.findByRole( 'dialog', { name: 'What Ledger can use' } ) );
	};
	let dialog = await open();
	expect( await dialog.findByRole( 'checkbox', { name: 'Read and search files' } ) ).toBeChecked();
	expect( dialog.getByRole( 'checkbox', { name: 'shop/refund' } ) ).toBeChecked();
	expect( dialog.queryByRole( 'checkbox', { name: 'Create sites' } ) ).not.toBeInTheDocument();
	fireEvent.click(
		dialog.getByRole( 'checkbox', { name: 'Look things up with the site’s plugins' } )
	);
	fireEvent.click( dialog.getByRole( 'button', { name: 'Save' } ) );
	expect( await dialog.findByText( refusal ) ).toBeVisible();
	fireEvent.click( dialog.getByRole( 'button', { name: 'Save' } ) );
	await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
	expect( policy ).toEqual( {
		mode: 'allow',
		tools: [ 'read', 'grep', 'find', 'ls', 'shop/refund' ],
		categories: [ 'readonly' ],
	} );

	// What a move saves for a shortcut is that shortcut here too.
	for ( const [ label, categories ] of [
		[ 'Read-only', [ 'studio-own', 'studio-read' ] ],
		[ 'Chat only', [ 'studio-own' ] ],
	] as const ) {
		policy = getLiveSiteToolPolicy( { mode: 'allow', tools: [], categories } );
		dialog = await open();
		expect( await dialog.findByRole( 'combobox', { name: 'Tools' } ) ).toHaveTextContent( label );
		fireEvent.click( dialog.getByRole( 'button', { name: 'Cancel' } ) );
		await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
	}
} );

it( 'has a live site’s bot stop asking the user, once the site takes that', async () => {
	let mode = 'ask';
	const refusal = 'Your WordPress account can’t do this on the site.';
	const runSitesAction = vi.fn( async ( _provider, action, input ) => {
		if ( action === 'setApprovalMode' ) {
			if ( runSitesAction.mock.calls.filter( ( [ , name ] ) => name === action ).length === 1 )
				throw new RemoteSiteError( refusal, 'site_approvals' );
			mode = input.mode;
		}
		return { mode, source: 'agent' };
	} );
	const connector = createFakeConnector(
		{ user: TEST_USER, preferences: { multiplayer: true } },
		{
			listAccountSites: async ( provider ) =>
				provider === 'wpcom'
					? ( [ { ...LIVE_SITE, agents: [ { id: 'ledger', name: 'Ledger' } ] } ] as SyncSite[] )
					: [],
			listConversationAgents: async () => [ { id: 'ledger', name: 'Ledger' } ],
			runSitesAction,
		}
	);
	renderWithProviders( <BotsPanel />, { connector } );
	fireEvent.click( await screen.findByRole( 'button', { name: 'Actions for Ledger' } ) );
	fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Confirming changes' } ) );
	const dialog = within( await screen.findByRole( 'dialog', { name: 'Confirming changes' } ) );
	const select = await dialog.findByRole( 'combobox', { name: 'For you' } );
	expect( select ).toHaveTextContent( 'Ask for approval' );
	expect( select ).toHaveAccessibleDescription( 'This follows the bot’s setting for everyone.' );
	expect( dialog.queryByRole( 'combobox', { name: 'For everyone else' } ) ).not.toBeInTheDocument();
	await userEvent.click( select );
	await userEvent.click( await screen.findByRole( 'option', { name: 'Approve for me' } ) );
	fireEvent.click( dialog.getByRole( 'button', { name: 'Save' } ) );
	expect( await dialog.findByText( refusal ) ).toBeVisible();
	expect( mode ).toBe( 'ask' );
	fireEvent.click( dialog.getByRole( 'button', { name: 'Save' } ) );
	await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
	expect( runSitesAction ).toHaveBeenLastCalledWith(
		'wpcom',
		'setApprovalMode',
		expect.objectContaining( { agent: 'ledger', mode: 'approve' } )
	);
} );

it.each( [
	[ 'agent', false, [] ],
	[ 'agent', true, [ 'approve', 'approve' ] ],
	// Without a choice of their own, what the dialog shows for them stays.
	[ 'default', false, [ 'ask', 'ask' ] ],
] )(
	'saves the bot’s setting first without repeating it on retry (source: %s, personal edit: %s)',
	async ( source, editPersonal, personal ) => {
		const refusal = 'Your WordPress account can’t do this on the site.';
		let refusePersonal = true;
		const runSitesAction = vi.fn( async ( _provider, action, input ) => {
			if ( action === 'approvalMode' ) return { mode: 'ask', source, everyone: 'ask' };
			if ( action === 'setApprovalMode' && ! input.scope && refusePersonal ) {
				refusePersonal = false;
				throw new RemoteSiteError( refusal, 'site_approvals' );
			}
			return { mode: input.mode };
		} );
		const writes = () =>
			runSitesAction.mock.calls.filter( ( [ , name ] ) => name === 'setApprovalMode' );
		const connector = createFakeConnector(
			{ user: TEST_USER, preferences: { multiplayer: true } },
			{
				listAccountSites: async ( provider ) =>
					provider === 'wpcom'
						? ( [ { ...LIVE_SITE, agents: [ { id: 'ledger', name: 'Ledger' } ] } ] as SyncSite[] )
						: [],
				listConversationAgents: async () => [ { id: 'ledger', name: 'Ledger' } ],
				runSitesAction,
			}
		);
		renderWithProviders( <BotsPanel />, { connector } );
		fireEvent.click( await screen.findByRole( 'button', { name: 'Actions for Ledger' } ) );
		fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Confirming changes' } ) );
		const dialog = within( await screen.findByRole( 'dialog', { name: 'Confirming changes' } ) );
		await userEvent.click( await dialog.findByRole( 'combobox', { name: 'For everyone else' } ) );
		await userEvent.click( await screen.findByRole( 'option', { name: 'Approve for them' } ) );
		if ( editPersonal ) {
			await userEvent.click( dialog.getByRole( 'combobox', { name: 'For you' } ) );
			await userEvent.click( await screen.findByRole( 'option', { name: 'Approve for me' } ) );
		}
		fireEvent.click( dialog.getByRole( 'button', { name: 'Save' } ) );
		if ( personal.length ) {
			expect( await dialog.findByText( refusal ) ).toBeVisible();
			fireEvent.click( dialog.getByRole( 'button', { name: 'Save' } ) );
		}
		await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
		expect( writes().map( ( [ , , { mode, scope } ] ) => [ mode, scope ] ) ).toEqual( [
			[ 'approve', 'agent' ],
			...personal.map( ( mode ) => [ mode, undefined ] ),
		] );
	}
);

it( 'sets how a live site’s bot confirms one kind of change, and only repeats what failed', async () => {
	let refuse = true;
	const runSitesAction = vi.fn( async ( _provider, action, input ) => {
		if ( action === 'approvalMode' )
			return {
				mode: 'ask',
				source: 'person',
				everyone: 'ask',
				exceptions: [ { person: '2', mode: 'approve' } ],
			};
		if ( action === 'approvalTools' ) return [ { name: 'refund', label: 'Refund order' } ];
		if ( action === 'organizationMembers' )
			return { canUpdate: false, members: [ { type: 'person', id: '2', name: 'Dana' } ] };
		if ( input.mode === 'default' && refuse ) {
			refuse = false;
			throw new RemoteSiteError( 'Not now.', 'site_approvals' );
		}
		return { mode: 'ask' };
	} );
	const connector = createFakeConnector(
		{ user: TEST_USER, preferences: { multiplayer: true } },
		{
			listAccountSites: async ( provider ) =>
				provider === 'wpcom'
					? ( [ { ...LIVE_SITE, agents: [ { id: 'ledger', name: 'Ledger' } ] } ] as SyncSite[] )
					: [],
			listConversationAgents: async () => [ { id: 'ledger', name: 'Ledger' } ],
			runSitesAction,
		}
	);
	renderWithProviders( <BotsPanel />, { connector } );
	fireEvent.click( await screen.findByRole( 'button', { name: 'Actions for Ledger' } ) );
	fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Confirming changes' } ) );
	const dialog = within( await screen.findByRole( 'dialog', { name: 'Confirming changes' } ) );
	fireEvent.click( await dialog.findByRole( 'button', { name: 'Remove Dana' } ) );
	fireEvent.click( dialog.getByRole( 'button', { name: 'Add exception' } ) );
	const add = dialog.getByRole( 'button', { name: 'Add' } );
	expect( add ).toBeDisabled();
	expect( dialog.getByRole( 'combobox', { name: 'Person' } ) ).toHaveFocus();
	await userEvent.click( dialog.getByRole( 'combobox', { name: 'Change' } ) );
	await userEvent.click( await screen.findByRole( 'option', { name: 'Refund order' } ) );
	fireEvent.click( add );
	expect( dialog.getByRole( 'button', { name: 'Add exception' } ) ).toHaveFocus();
	expect( dialog.getByRole( 'button', { name: 'Remove Refund order' } ) ).toBeVisible();
	fireEvent.click( dialog.getByRole( 'button', { name: 'Save' } ) );
	expect( await dialog.findByText( 'Not now.' ) ).toBeVisible();
	fireEvent.click( dialog.getByRole( 'button', { name: 'Save' } ) );
	await waitFor( () => expect( screen.queryByRole( 'dialog' ) ).not.toBeInTheDocument() );
	const removal = { scope: 'agent', person: '2', mode: 'default' };
	expect(
		runSitesAction.mock.calls
			.filter( ( [ , name ] ) => name === 'setApprovalMode' )
			.map( ( [ , , { site: _site, agent: _agent, ...input } ] ) => input )
	).toEqual( [ { scope: 'agent', tool: 'refund', mode: 'ask' }, removal, removal ] );
} );

const AUTOMATION: Automation = {
	id: '7',
	name: 'Overdue invoices',
	bot: 'ledger',
	chat: 'chat-1',
	message: 'List the overdue invoices.',
	schedule: '0 9 * * 1',
	when: 'Every Monday at 9:00',
	paused: false,
	next: null,
	last: null,
};

it( 'lists automations, and pauses and deletes one', async () => {
	let automations = [ AUTOMATION ];
	const change = vi
		.fn()
		.mockRejectedValueOnce( new Error( 'fetch failed' ) )
		.mockImplementation( async ( { action }: AutomationChange ) => {
			automations =
				action === 'delete'
					? []
					: automations.map( ( item ) => ( { ...item, paused: action === 'pause' } ) );
			return automations;
		} );
	const connector = createFakeConnector(
		{
			user: TEST_USER,
			sessions: [ { summary: makeSession( { id: 'chat-1', title: 'Books' } ), entries: [] } ],
		},
		{
			getOrganizationBots: async () => [
				{ id: 'studio', name: 'WordPress Studio', answers: 'always' },
				{ id: 'ledger', name: 'Ledger', answers: 'mention' },
			],
			getOrganizationAutomations: async () => automations,
			changeOrganizationAutomation: change,
		}
	);
	const { history } = renderWithProviders( <AutomationsPanel />, { connector } );
	const toggle = await screen.findByRole( 'switch', { name: 'Run Overdue invoices' } );
	expect( await screen.findByText( 'Ledger · Every Monday at 9:00' ) ).toBeVisible();
	expect( await screen.findByText( 'Replies in “Books”' ) ).toBeVisible();
	expect( screen.getByText( 'Hasn’t run yet' ) ).toBeVisible();

	await userEvent.click( toggle );
	expect( await screen.findByText( 'Couldn’t connect' ) ).toBeVisible();
	expect( toggle ).toBeChecked();
	await userEvent.click( toggle );
	await waitFor( () => expect( automations[ 0 ].paused ).toBe( true ) );
	await waitFor( () => expect( toggle ).not.toBeChecked() );

	const choose = async ( name: string ) => {
		const actions = screen.getByRole( 'button', { name: 'Actions for Overdue invoices' } );
		await waitFor( () => expect( actions ).toBeEnabled() );
		await userEvent.click( actions );
		await userEvent.click( await screen.findByRole( 'menuitem', { name } ) );
	};
	await choose( 'Open chat' );
	expect( history.location.pathname ).toBe( '/sessions/chat-1' );
	await choose( 'Delete' );
	fireEvent.click(
		within( screen.getByRole( 'alertdialog' ) ).getByRole( 'button', { name: 'Delete' } )
	);
	await waitFor( () => expect( toggle ).not.toBeInTheDocument() );
} );

it( 'lists a live site’s automations, and pauses, edits and deletes one', async () => {
	let automations: SiteAutomation[] = [
		{
			id: '7',
			name: 'Overdue invoices',
			asks: { step: 'step_7', of: 'message' },
			owned: true,
			bot: 'ledger',
			conversation: 'chat-1',
			schedule: '0 9 * * 1,5',
			reads: 'https://example.com/feed',
			paused: false,
			next: Date.UTC( 2027, 0, 4, 12 ) / 1000,
			last: 1,
			running: false,
			failed: true,
		},
	];
	let message = 'List them.';
	const change = vi.fn().mockRejectedValueOnce( new RemoteSiteError( 'Your account can’t.' ) );
	const connector = createFakeConnector(
		{ user: TEST_USER, preferences: { multiplayer: true } },
		{
			listAccountSites: async ( provider ) =>
				provider === 'wpcom'
					? ( [
							{ ...LIVE_SITE, agents: [ { id: 'ledger', name: 'Ledger' } ] },
							{
								...LIVE_SITE,
								id: 124,
								name: 'Down',
								url: 'https://down.example.com',
								agents: [ { id: 'mia', name: 'Mia' } ],
							},
					  ] as SyncSite[] )
					: [],
			listConversationAgents: async () => [ { id: 'ledger', name: 'Ledger' } ],
			runSitesAction: async ( _provider, action, input ) => {
				if ( input?.site === '124' ) throw new Error( 'Unreachable' );
				if ( action === 'automations' )
					return [ { site: 'franklin.example.com', name: 'Franklin Works', automations } ];
				if ( action === 'automationMessage' ) return { message };
				await change( action, input );
				message = input?.message ?? message;
				automations =
					action === 'editAutomation'
						? automations
						: input?.change === 'delete'
						? []
						: automations.map( ( item ) => ( {
								...item,
								...( input?.change === 'run'
									? { running: true }
									: { paused: input?.change === 'pause' } ),
						  } ) );
				return { success: true };
			},
		}
	);
	const { history } = renderWithProviders( <AutomationsPanel />, { connector } );
	const group = within( await screen.findByRole( 'group', { name: 'On your live sites' } ) );
	const toggle = await group.findByRole( 'switch', { name: 'Run Overdue invoices' } );
	expect( await group.findByText( 'Ledger · Every Monday and Friday' ) ).toBeVisible();
	expect( group.getByText( 'Reads what’s new at https://example.com/feed' ) ).toBeVisible();
	expect( group.getByText( /^Next run: Mon, Jan 4/ ) ).toBeVisible();
	expect( group.getByText( /^Last run failed: / ) ).toBeVisible();
	expect( await group.findByText( 'Couldn’t load this site’s automations' ) ).toBeVisible();

	await userEvent.click( toggle );
	expect( await group.findByText( 'Your account can’t.' ) ).toBeVisible();
	expect( toggle ).toBeChecked();
	await userEvent.click( toggle );
	await waitFor( () => expect( toggle ).not.toBeChecked() );
	expect( change ).toHaveBeenLastCalledWith( 'changeAutomation', {
		site: '123',
		on: 'franklin.example.com',
		automation: '7',
		change: 'pause',
	} );

	const choose = async ( name: string ) => {
		const actions = group.getByRole( 'button', { name: 'Actions for Overdue invoices' } );
		await waitFor( () => expect( actions ).toBeEnabled() );
		await userEvent.click( actions );
		await userEvent.click( await screen.findByRole( 'menuitem', { name } ) );
	};
	await choose( 'Edit' );
	const dialog = within( await screen.findByRole( 'dialog', { name: 'Edit automation' } ) );
	const box = await dialog.findByRole( 'textbox', { name: 'What should the bot do?' } );
	expect( box ).toHaveValue( 'List them.' );
	expect( dialog.getByRole( 'button', { name: 'Save' } ) ).toBeDisabled();
	await userEvent.type( box, ' Oldest first.' );
	change.mockRejectedValueOnce( new RemoteSiteError( 'Your account can’t.' ) );
	await userEvent.click( dialog.getByRole( 'button', { name: 'Save' } ) );
	expect( await dialog.findByText( 'Your account can’t.' ) ).toBeVisible();
	await userEvent.click( dialog.getByRole( 'button', { name: 'Save' } ) );
	await waitFor( () => expect( box ).not.toBeInTheDocument() );
	expect( change ).toHaveBeenLastCalledWith( 'editAutomation', {
		site: '123',
		on: 'franklin.example.com',
		automation: '7',
		step: 'step_7',
		of: 'message',
		message: 'List them. Oldest first.',
	} );
	await choose( 'Edit' );
	// Two days a week is more than the form can say, so it stays until another is picked.
	await userEvent.click( screen.getByRole( 'combobox', { name: 'Repeat' } ) );
	await userEvent.click( await screen.findByRole( 'option', { name: 'Every week' } ) );
	fireEvent.change( screen.getByLabelText( 'Time' ), { target: { value: '14:30' } } );
	await userEvent.click( screen.getByRole( 'button', { name: 'Save' } ) );
	await waitFor( () =>
		expect( change ).toHaveBeenLastCalledWith( 'editAutomation', {
			site: '123',
			on: 'franklin.example.com',
			automation: '7',
			schedule: '30 14 * * 1',
		} )
	);
	await choose( 'Run now' );
	expect( await group.findByText( 'Running…' ) ).toBeVisible();
	await choose( 'Open chat' );
	expect( history.location.pathname ).toBe( '/sites/wpcom%3A123/conversations/chat-1' );
	await choose( 'Delete' );
	fireEvent.click(
		within( screen.getByRole( 'alertdialog' ) ).getByRole( 'button', { name: 'Delete' } )
	);
	await waitFor( () => expect( toggle ).not.toBeInTheDocument() );
} );

it( 'has every automation of a network in one list, failed ones first', async () => {
	const automation = ( id: string, name: string, values: object = {} ) => ( {
		id,
		name,
		owned: false,
		schedule: 'daily',
		paused: false,
		next: null,
		last: 1,
		running: false,
		failed: false,
		...values,
	} );
	const drafts = {
		asks: { step: 's1', of: 'ai' },
		source: 'Reddit',
		destination: { name: 'WordPress', postType: 'News Wire', status: 'draft' },
	};
	const change = vi.fn();
	const site = ( name: string, automations: object[], failed?: boolean ) => ( {
		site: `${ name.toLowerCase() }.example.com`,
		name,
		automations,
		failed,
	} );
	const connector = createFakeConnector(
		{ user: TEST_USER, preferences: { multiplayer: true } },
		{
			listAccountSites: async ( provider ) =>
				provider === 'wpcom'
					? ( [
							{ ...LIVE_SITE, agents: [ { id: 'ledger', name: 'Ledger' } ] },
							// Of the same network, and connected by itself.
							{
								...LIVE_SITE,
								id: 124,
								name: 'Shop',
								url: 'https://shop.example.com',
								agents: [ { id: 'ledger', name: 'Ledger' } ],
							},
					  ] as SyncSite[] )
					: [],
			listConversationAgents: async () => [ { id: 'ledger', name: 'Ledger' } ],
			runSitesAction: async ( _provider, action, input ) => {
				if ( action === 'automationMessage' ) return { message: 'Write a post.' };
				if ( action !== 'automations' ) {
					change( action, input );
					return { success: true };
				}
				const shop = site( 'Shop', [ automation( '1', 'Stock check' ) ] );
				return input?.site === '124'
					? [ shop ]
					: [
							site( 'Franklin', [ automation( '1', 'Overdue invoices', { bot: 'ledger' } ) ] ),
							site( 'Events', [
								...Array.from( { length: 60 }, ( _, index ) =>
									automation( `${ index + 1 }`, `Venue ${ index + 1 }` )
								),
								automation( '99', 'Zebra Hall', { failed: true, group: 'Austin Events' } ),
							] ),
							site( 'Wire', [ automation( '1', 'Festival news', { owned: true, ...drafts } ) ] ),
							site( 'Down', [], true ),
							shop,
					  ];
			},
		}
	);
	renderWithProviders( <AutomationsPanel />, { connector } );
	const group = within( await screen.findByRole( 'group', { name: 'On your live sites' } ) );
	expect( await group.findByText( '64 automations' ) ).toBeVisible();
	expect( group.getByText( '1 failed on its last run' ) ).toBeVisible();
	expect( group.getByText( 'Down' ) ).toBeVisible();
	const names = ( within: typeof group ) =>
		within.getAllByRole( 'switch' ).map( ( item ) => item.getAttribute( 'aria-label' ) );
	expect( names( group ) ).toEqual( [
		'Run Zebra Hall',
		'Run Festival news',
		'Run Overdue invoices',
		'Run Stock check',
		'Run Venue 1',
	] );
	expect( group.getByText( 'Reddit → News Wire (drafts) · Every day' ) ).toBeVisible();

	await userEvent.click( group.getByRole( 'button', { name: 'View all' } ) );
	const dialog = within( await screen.findByRole( 'dialog' ) );
	expect( dialog.getAllByRole( 'switch' ) ).toHaveLength( 50 );
	const search = ( value: string ) =>
		fireEvent.change( dialog.getByRole( 'searchbox' ), { target: { value } } );
	search( 'austin' );
	expect( names( dialog ) ).toEqual( [ 'Run Zebra Hall' ] );
	search( 'news wire' );
	await userEvent.click( dialog.getByRole( 'button', { name: 'Actions for Festival news' } ) );
	await userEvent.click( await screen.findByRole( 'menuitem', { name: 'Edit' } ) );
	const box = await screen.findByRole( 'textbox', { name: 'What should AI do?' } );
	await userEvent.type( box, ' Keep it short.' );
	await userEvent.click( screen.getByRole( 'button', { name: 'Save' } ) );
	await waitFor( () =>
		expect( change ).toHaveBeenCalledWith( 'editAutomation', {
			site: '123',
			on: 'wire.example.com',
			automation: '1',
			step: 's1',
			of: 'ai',
			message: 'Write a post. Keep it short.',
		} )
	);
} );

it( 'moves a bot to a live site', async () => {
	let bots: OrganizationBot[] = [
		{ id: 'studio', name: 'WordPress Studio', answers: 'always' },
		{
			id: 'ledger',
			name: 'Ledger',
			answers: 'mention',
			toolPolicy: { mode: 'deny', tools: [ 'Bash' ] },
		},
	];
	const moved = () => bots.length === 1;
	const moveOrganizationBot = vi
		.fn()
		.mockRejectedValueOnce( new Error( 'This site can’t run bots yet.' ) )
		.mockImplementation(
			async ( id: string ) => ( bots = bots.filter( ( bot ) => bot.id !== id ) )
		);
	const connector = createFakeConnector(
		{ user: TEST_USER, preferences: { multiplayer: true } },
		{
			listAccountSites: async ( provider ) =>
				provider === 'wpcom'
					? ( [
							{ ...LIVE_SITE, agents: moved() ? [ { id: 'ledger', name: 'Ledger' } ] : undefined },
					  ] as SyncSite[] )
					: [],
			listConversationAgents: async () => ( moved() ? [ { id: 'ledger', name: 'Ledger' } ] : [] ),
			getOrganizationBots: async () => bots,
			moveOrganizationBot,
		}
	);
	renderWithProviders( <BotsPanel />, { connector } );
	fireEvent.click( await screen.findByRole( 'button', { name: 'Actions for Ledger' } ) );
	fireEvent.click( await screen.findByRole( 'menuitem', { name: 'Move to a live site' } ) );
	expect( await screen.findByText( /starts there without tools/ ) ).toBeVisible();
	click( 'Move' );
	expect( await screen.findByText( 'This site can’t run bots yet.' ) ).toBeVisible();
	click( 'Move' );
	const live = within( await screen.findByRole( 'group', { name: 'On your live sites' } ) );
	expect( await live.findByText( 'Ledger' ) ).toBeVisible();
	expect( screen.getAllByText( 'Ledger' ) ).toHaveLength( 1 );
	expect( moveOrganizationBot ).toHaveBeenLastCalledWith( 'ledger', `wpcom:${ LIVE_SITE.id }` );
} );
