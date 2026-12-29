import { vi } from 'vitest';
import { resolveConversationTools, resolveExternalTools } from '@studio/agent/node/tools';
import { createFakeHost, fakeSite } from './fake-host';
import type { StudioAgentHost, StudioAgentUi } from '@studio/agent/core/host';
import type { UiControlResult } from '@studio/agent/protocol/ui-control';

const UI_TOOLS = [
	'ui_state',
	'ui_tabs',
	'ui_navigate',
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

	it( 'send the app the site by its id, and hand back what it answers', async () => {
		withControl();
		control.mockResolvedValueOnce( { ok: true, data: { tabs: [ { id: 't1' } ] } } );

		expect( await call( 'ui_tabs', { action: 'open', site: 'My Site', kind: 'email' } ) ).toBe(
			'{"tabs":[{"id":"t1"}]}'
		);
		expect( host.sites.resolve ).toHaveBeenCalledWith( 'My Site' );
		expect( control.mock.calls[ 0 ][ 0 ] ).toEqual( {
			type: 'tabs.open',
			siteId: fakeSite.id,
			kind: 'email',
			path: undefined,
			background: undefined,
		} );

		await call( 'ui_tabs', { action: 'back' } );
		expect( control.mock.lastCall?.[ 0 ] ).toEqual( { type: 'tabs.browser', command: 'back' } );

		await call( 'ui_chats', { action: 'archive', chat_id: 'chat-1' } );
		expect( control.mock.lastCall?.[ 0 ] ).toEqual( {
			type: 'chats.update',
			sessionId: 'chat-1',
			patch: { archived: true },
		} );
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
			'Nothing was changed: colorScheme takes one of: system, light, dark; sidebarPins is not a setting; experimental.unknown is not a setting.'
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
