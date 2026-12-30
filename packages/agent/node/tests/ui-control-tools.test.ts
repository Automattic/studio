import { vi } from 'vitest';
import { resolveConversationTools, resolveExternalTools } from '@studio/agent/node/tools';
import { createFakeHost, fakeSite } from './fake-host';
import type { StudioAgentHost, StudioAgentUi } from '@studio/agent/core/host';
import type { UiControlResult } from '@studio/agent/protocol/ui-control';

const UI_TOOLS = [
	'ui_state',
	'ui_tabs',
	'ui_dialogs',
	'ui_layout',
	'ui_chats',
	'ui_open_in',
	'ui_settings',
];

describe( 'the tools that drive the Studio app', () => {
	let host: StudioAgentHost;
	const control = vi.fn< ( action: unknown ) => Promise< UiControlResult > >();
	const onAskUser = vi.fn();
	const settings = {
		read: vi.fn< NonNullable< StudioAgentUi[ 'settings' ] >[ 'read' ] >(),
		write: vi.fn< NonNullable< StudioAgentUi[ 'settings' ] >[ 'write' ] >(),
	};

	const tools = ( options: { unattended?: boolean; canAsk?: boolean } = {} ) =>
		resolveConversationTools( host, {
			onAskUser: options.canAsk === false ? undefined : onAskUser,
			unattended: options.unattended,
			tracks: {} as never,
		} );
	const names = ( options?: Parameters< typeof tools >[ 0 ] ) =>
		tools( options ).map( ( tool ) => tool.name );
	const call = async ( name: string, args: Record< string, unknown > ) => {
		const result = await tools()
			.find( ( tool ) => tool.name === name )!
			.rawHandler( args as never );
		return ( result.content[ 0 ] as { text: string } ).text;
	};

	beforeEach( () => {
		vi.resetAllMocks();
		host = createFakeHost();
		vi.mocked( host.sites.resolve ).mockResolvedValue( fakeSite );
		control.mockResolvedValue( { ok: true } );
		settings.read.mockResolvedValue( {
			colorScheme: 'light',
			agentAutoMode: false,
			sidebarPins: [ 'site:one' ],
			experimentalFeatures: { multiplayer: false },
		} as Awaited< ReturnType< typeof settings.read > > );
		settings.write.mockResolvedValue();
	} );

	const withControl = () => {
		host.ui = { showArtifact: vi.fn(), reloadPreview: vi.fn(), control, settings };
	};

	it( 'are offered only where an app can be driven, with someone watching it', () => {
		// A terminal session and `studio mcp` have no app.
		expect( names() ).not.toEqual( expect.arrayContaining( [ 'ui_state' ] ) );
		expect( resolveExternalTools( host ).map( ( tool ) => tool.name ) ).not.toContain( 'ui_state' );

		// An app that shows the chat but can't be driven, as when the feature is off.
		host.ui = { showArtifact: vi.fn(), reloadPreview: vi.fn() };
		expect( names().filter( ( name ) => name.startsWith( 'ui_' ) ) ).toEqual( [] );

		withControl();
		expect( names() ).toEqual( expect.arrayContaining( UI_TOOLS ) );
		expect( names( { unattended: true } ).filter( ( name ) => name.startsWith( 'ui_' ) ) ).toEqual(
			[]
		);
	} );

	it( 'open terminal tabs only where the app has terminals for the site', async () => {
		const tabsTool = ( options: { liveSite?: never } = {} ) =>
			resolveConversationTools( host, { onAskUser, tracks: {} as never, ...options } ).find(
				( tool ) => tool.name === 'ui_tabs'
			)!;
		const kinds = ( tool: ReturnType< typeof tabsTool > ) =>
			JSON.stringify( ( tool.parameters as { properties: { kind: unknown } } ).properties.kind );
		const stateTool = () => tools().find( ( tool ) => tool.name === 'ui_state' )!;

		withControl();
		expect( kinds( tabsTool() ) ).not.toContain( 'terminal' );
		expect( tabsTool().description ).not.toContain( 'terminal' );
		expect( stateTool().description ).not.toContain( 'terminal' );

		host.ui = { ...host.ui!, terminals: {} as never };
		expect( kinds( tabsTool() ) ).toContain( 'terminal' );
		expect( tabsTool().description ).toContain( 'opens a terminal tab' );
		expect( stateTool().description ).toContain( 'terminalId' );
		await call( 'ui_tabs', { action: 'open', kind: 'terminal' } );
		expect( control.mock.lastCall?.[ 0 ] ).toMatchObject( { type: 'tabs.open', kind: 'terminal' } );

		// The terminals are on the app's computer, so a live site has none.
		expect( kinds( tabsTool( { liveSite: {} as never } ) ) ).not.toContain( 'terminal' );
	} );

	it( 'send the app what to do, and hand back what it answers', async () => {
		withControl();
		control.mockResolvedValueOnce( { ok: true, data: { tabs: [ { id: 't1' } ] } } );

		expect( await call( 'ui_tabs', { action: 'open', kind: 'email' } ) ).toBe(
			'{"tabs":[{"id":"t1"}]}'
		);
		expect( control.mock.calls[ 0 ][ 0 ] ).toEqual( {
			type: 'tabs.open',
			kind: 'email',
			path: undefined,
			background: undefined,
		} );

		await call( 'ui_tabs', { action: 'rename', tab_id: 't1', title: 'Orders' } );
		expect( control.mock.lastCall?.[ 0 ] ).toEqual( {
			type: 'tabs.rename',
			tabId: 't1',
			name: 'Orders',
		} );
		await call( 'ui_tabs', { action: 'rename', title: '' } );
		expect( control.mock.lastCall?.[ 0 ] ).toMatchObject( { type: 'tabs.rename', name: '' } );

		await call( 'ui_tabs', { action: 'back' } );
		expect( control.mock.lastCall?.[ 0 ] ).toEqual( { type: 'tabs.browser', command: 'back' } );

		await call( 'ui_chats', { action: 'archive', chat_id: 'chat-1' } );
		expect( control.mock.lastCall?.[ 0 ] ).toEqual( {
			type: 'chats.update',
			sessionId: 'chat-1',
			patch: { archived: true },
		} );

		await call( 'ui_chats', { action: 'unpin', chat_id: 'chat-1' } );
		expect( control.mock.lastCall?.[ 0 ] ).toMatchObject( { patch: { pinned: false } } );

		await call( 'ui_layout', { action: 'close_panel' } );
		expect( control.mock.lastCall?.[ 0 ] ).toEqual( { type: 'layout.set', panel: 'closed' } );
		await call( 'ui_layout', { action: 'hide_sidebar' } );
		expect( control.mock.lastCall?.[ 0 ] ).toEqual( { type: 'sidebar.set-open', open: false } );
		await call( 'ui_layout', { action: 'collapse_sites' } );
		expect( control.mock.lastCall?.[ 0 ] ).toEqual( { type: 'sidebar.collapse-sites' } );
		await call( 'ui_layout', { action: 'pin_site', site: 'My Site' } );
		expect( control.mock.lastCall?.[ 0 ] ).toEqual( {
			type: 'site.pin',
			siteId: fakeSite.id,
			pinned: true,
		} );

		await call( 'ui_open_in', { site: 'My Site', destination: 'editor' } );
		expect( host.sites.resolve ).toHaveBeenCalledWith( 'My Site' );
		expect( control.mock.lastCall?.[ 0 ] ).toEqual( {
			type: 'site.open-in',
			siteId: fakeSite.id,
			destination: 'editor',
		} );
	} );

	it( 'have no way to take the user out of the chat on screen', async () => {
		withControl();
		const schema = ( name: string ) =>
			JSON.stringify( tools().find( ( tool ) => tool.name === name )!.parameters );

		// No tool goes to another site or chat, and the tabs are the site on screen's.
		expect( names() ).not.toContain( 'ui_navigate' );
		expect( schema( 'ui_tabs' ) ).not.toContain( '"site"' );
		// A panel that fills the window hides the chat.
		expect( schema( 'ui_layout' ) ).not.toContain( 'fullscreen' );

		await call( 'ui_dialogs', { action: 'open_settings', section: 'appearance' } );
		expect( control.mock.lastCall?.[ 0 ] ).toEqual( {
			type: 'dialogs.open',
			dialog: 'settings',
			section: 'appearance',
			siteId: undefined,
			focus: undefined,
		} );
		await call( 'ui_dialogs', { action: 'close' } );
		expect( control.mock.lastCall?.[ 0 ] ).toEqual( { type: 'dialogs.close' } );
	} );

	it( 'fail with what the app says went wrong, and with what an action still needs', async () => {
		withControl();
		control.mockResolvedValueOnce( { ok: false, error: 'This chat is running.' } );
		await expect( call( 'ui_chats', { action: 'archive', chat_id: 'chat-1' } ) ).rejects.toThrow(
			'This chat is running.'
		);

		await expect( call( 'ui_tabs', { action: 'focus' } ) ).rejects.toThrow(
			'`tab_id` is required'
		);
		expect( control ).toHaveBeenCalledTimes( 1 );
	} );

	it( 'offer ui_settings only where the host can read and save the settings', () => {
		host.ui = { showArtifact: vi.fn(), reloadPreview: vi.fn(), control };
		expect( names() ).toContain( 'ui_state' );
		expect( names() ).not.toContain( 'ui_settings' );
	} );

	it( 'list the settings the agent can change, with their values and options', async () => {
		withControl();
		const { settings: listed } = JSON.parse( await call( 'ui_settings', { action: 'get' } ) );
		expect( listed ).toEqual(
			expect.arrayContaining( [
				{ key: 'colorScheme', value: 'light', options: [ 'system', 'light', 'dark' ] },
				{ key: 'agentAutoMode', value: false, guarded: true },
				{ key: 'experimental.multiplayer', value: false, guarded: true },
			] )
		);
		expect( listed.map( ( setting: { key: string } ) => setting.key ) ).not.toContain(
			'sidebarPins'
		);
		expect( settings.write ).not.toHaveBeenCalled();
	} );

	it( 'save an ordinary setting in the config file without asking or going through the app window', async () => {
		withControl();
		expect(
			await call( 'ui_settings', {
				action: 'set',
				changes: { colorScheme: 'dark', contrast: null },
			} )
		).toBe( '{"changed":["colorScheme","contrast"]}' );
		expect( onAskUser ).not.toHaveBeenCalled();
		expect( control ).not.toHaveBeenCalled();
		expect( settings.write ).toHaveBeenCalledWith(
			[ { colorScheme: 'dark', contrast: null } ],
			[ 'colorScheme', 'contrast' ]
		);
	} );

	it( 'save nothing when a key is not a setting or a value does not fit', async () => {
		withControl();
		await expect(
			call( 'ui_settings', {
				action: 'set',
				changes: {
					colorScheme: 'purple',
					sidebarPins: [],
					'experimental.unknown': true,
					agentAutoMode: true,
				},
			} )
		).rejects.toThrow(
			'Nothing was changed: colorScheme takes one of: system, light, dark; sidebarPins is not a setting you can change (use ui_layout or ui_chats to pin); experimental.unknown is not a setting.'
		);
		expect( onAskUser ).not.toHaveBeenCalled();
		expect( settings.write ).not.toHaveBeenCalled();
	} );

	it.each( [
		[ 'agentAutoMode', { agentAutoMode: true } ],
		[ 'confirmChatArchive', { confirmChatArchive: true } ],
		[ 'analyticsEnabled', { analyticsEnabled: true } ],
		[ 'checkpointsEnabled', { checkpointsEnabled: true } ],
		[
			'experimental.multiplayer',
			{ experimentalFeatureChange: { id: 'multiplayer', enabled: true } },
		],
	] )( 'save %s only once the user approved the card', async ( key, patch ) => {
		withControl();
		const set = () =>
			call( 'ui_settings', { action: 'set', changes: { [ key ]: true, colorScheme: 'dark' } } );

		onAskUser.mockResolvedValueOnce( { 'Change protected settings': 'Decline' } );
		await expect( set() ).rejects.toThrow( /^Not approved\./ );
		expect( onAskUser ).toHaveBeenCalledWith( [
			expect.objectContaining( { confirmation: { details: [ `${ key }: true` ] } } ),
		] );
		expect( settings.write ).not.toHaveBeenCalled();

		onAskUser.mockResolvedValueOnce( { 'Change protected settings': 'Approve' } );
		await set();
		expect( settings.write ).toHaveBeenCalledWith(
			expect.arrayContaining( [ expect.objectContaining( patch ) ] ),
			[ key, 'colorScheme' ]
		);
	} );

	it( 'never save a protected setting where nobody can approve it', async () => {
		withControl();
		const result = tools( { canAsk: false } )
			.find( ( tool ) => tool.name === 'ui_settings' )!
			.rawHandler( { action: 'set', changes: { agentAutoMode: true } } as never );
		await expect( result ).rejects.toThrow( 'Only the user can change agentAutoMode' );
		expect( settings.write ).not.toHaveBeenCalled();
	} );
} );
