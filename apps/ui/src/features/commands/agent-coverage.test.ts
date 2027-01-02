import { expect, it } from 'vitest';
import type { SessionUIAction } from '@/data/use-session-ui';
import type { SiteManagementActionId } from '@/features/sites';
import type { UiControlAction } from '@studio/agent/protocol/ui-control';

// What the app can do, with how the agent does the same. A new command or a new change to the
// UI store fails here until someone decides which it is.
type AgentRoute =
	// An action of the agent's UI tools.
	| { ui: UiControlAction[ 'type' ] }
	// Another tool of the agent, or a setting ui_settings changes.
	| { tool: string }
	| { setting: string }
	// The agent can't, on purpose.
	| { never: string }
	// Nothing speaks against it: the agent can't yet.
	| { missing: true };

const COMMANDS: Record< string, AgentRoute > = {
	'new-site': { ui: 'dialogs.open' },
	settings: { ui: 'dialogs.open' },
	'color-scheme': { setting: 'colorScheme' },
	sidebar: { ui: 'sidebar.set-open' },
	panel: { ui: 'layout.set' },
	'send-feedback': { tool: 'send_feedback' },
	'collapse-all': { ui: 'sidebar.collapse-sites' },
	'take-tour': { never: 'it takes over the window' },
	login: { never: 'only the user signs in' },
	'create-account': { never: 'only the user signs in' },

	'pin-chat': { ui: 'chats.update' },
	'rename-chat': { ui: 'chats.update' },
	'archive-chat': { ui: 'chats.update' },

	'new-chat': { never: 'it would take the user out of the chat; offer_new_chat asks them' },
	lifecycle: { tool: 'site_start, site_stop' },
	restart: { tool: 'site_stop, site_start' },
	'stop-others': { tool: 'site_stop' },
	'stop-all': { tool: 'site_stop' },
	'site-settings': { ui: 'dialogs.open' },
	'rename-site': { tool: 'site_set' },
	admin: { ui: 'tabs.open' },
	'staff-admin': { ui: 'tabs.open' },
	database: { ui: 'tabs.open' },
	email: { ui: 'tabs.open' },
	reload: { ui: 'tabs.browser' },
	annotate: { never: 'the user points at the page with it' },
	publish: { tool: 'site_push, preview_create' },
	'copy-url': { tool: 'site_info' },
	'pin-site': { ui: 'site.pin' },
};

const STORE_CHANGES: Record< SessionUIAction[ 'type' ], AgentRoute > = {
	'panel/set-open': { ui: 'layout.set' },
	'panel/toggle': { ui: 'layout.set' },
	'panel/set-fullscreen': { never: 'it hides the chat' },
	'panel/reset-layout': { never: 'part of resetting the interface, which the user does' },
	'preview/navigate': { ui: 'tabs.navigate' },
	'preview/reload': { ui: 'tabs.browser' },
	'preview/update-path': { never: 'the app keeps track of the page with it' },
	'preview/reset-site-path': { never: 'the app does it when a site stops' },
	'preview/set-site': { never: 'it would take the user out of the chat' },
	'preview/set-revealing': { never: 'a step of an animation' },
	'tabs/change': { ui: 'tabs.open' },
	'tabs/forget-site': { never: 'the app does it when a site is deleted' },
};

// The site menu's rows, which are commands too.
const SITE_MANAGEMENT: Record< SiteManagementActionId, AgentRoute > = {
	duplicate: { tool: 'site_copy' },
	import: { tool: 'site_import' },
	export: { tool: 'site_export' },
	'export-db': { tool: 'site_export' },
	delete: { tool: 'site_delete' },
};

// Read from the source, so a command that shows only in some state counts too.
it( 'says how the agent does what each command of the app does', () => {
	const sources = import.meta.glob< string >(
		[ './*-commands.ts', '../../data/use-panel-command.ts' ],
		{ query: '?raw', import: 'default', eager: true }
	);
	const ids = Object.values( sources ).flatMap( ( source ) =>
		[ ...source.matchAll( /^\t+(?:id|name): '([a-z-]+)',$/gm ) ].map( ( match ) => match[ 1 ] )
	);
	expect( [ ...new Set( ids ) ].sort() ).toEqual( Object.keys( COMMANDS ).sort() );
} );

it( 'leaves nothing out of the agent’s reach without a reason', () => {
	const missing = Object.entries( { ...COMMANDS, ...SITE_MANAGEMENT, ...STORE_CHANGES } )
		.filter( ( [ , route ] ) => 'missing' in route )
		.map( ( [ id ] ) => id );
	expect( missing ).toEqual( [] );
} );
