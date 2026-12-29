import {
	describeSettings,
	isGuardedUiSetting,
	toPreferencePatches,
	UI_GUARDED_SETTINGS,
} from '@studio/agent/core/ui-settings';
import {
	UI_BROWSER_COMMANDS,
	UI_OPEN_IN_DESTINATIONS,
	UI_PANEL_STATES,
	UI_TAB_KINDS,
	type UiControlAction,
} from '@studio/agent/protocol/ui-control';
import { __, sprintf } from '@wordpress/i18n';
import { Type } from 'typebox';
import { defineTool, LOCAL_CHANGE, READ_ONLY, type StudioToolDefinition } from './define-tool';
import { textResult } from './utils';
import type { StudioAgentHost } from '@studio/agent/core/host';
import type { AskUserHandler } from '@studio/agent/core/types';

const SITE = Type.Optional(
	Type.String( {
		description: 'The name or path of the site. Leave it out for the site on screen.',
	} )
);

// Runs `action` in the app and returns what it answers as the tool's text.
async function control( host: StudioAgentHost, action: UiControlAction, signal?: AbortSignal ) {
	if ( ! host.ui?.control ) {
		throw new Error( 'No Studio app shows this chat, so there is no UI to control.' );
	}
	const result = await host.ui.control( action, signal );
	if ( ! result.ok ) {
		throw new Error( result.error );
	}
	return textResult( result.data === undefined ? 'Done.' : JSON.stringify( result.data ) );
}

async function siteId( host: StudioAgentHost, site: string | undefined ) {
	return site ? ( await host.sites.resolve( site ) ).id : undefined;
}

function required< T >( value: T | undefined, name: string, action: string ): T {
	if ( value === undefined || value === '' ) {
		throw new Error( `\`${ name }\` is required for "${ action }".` );
	}
	return value;
}

const uiStateTool = defineTool(
	'ui_state',
	'Reads what the Studio app shows right now: the site and chat on screen, whether the panel beside the chat is open, its tabs with their ids, and the settings section that is open. Call it before you close, focus or navigate a tab, to get its id.',
	{},
	async ( _args, { host, signal } ) => control( host, { type: 'state.get' }, signal ),
	{
		promptSnippet: 'Read what the Studio app shows: site, chat, panel and tabs',
		annotations: READ_ONLY,
	}
);

const TAB_ACTIONS = [ 'open', 'close', 'focus', 'navigate', ...UI_BROWSER_COMMANDS ] as const;

const uiTabsTool = defineTool(
	'ui_tabs',
	'Opens, closes, focuses and navigates the tabs of the panel beside the chat, as the user would. The user watches the app change, so use it when they ask to see or arrange something, not as a step of other work. ' +
		'"open" adds a tab: `kind` picks the site (frontend), WP Admin (admin), the database, the email log (email) or the design system (design), and `path` a page of the site, such as "/about/" or "/wp-admin/plugins.php". It starts a stopped site and opens the panel. ' +
		'"close" closes `tab_id`, the selected tab without it, or every tab with `all`; closing the last tab closes the panel. "focus" selects `tab_id`. "navigate" moves `tab_id`, or the selected tab, to `path`. ' +
		'"back", "forward" and "reload" act on the selected tab. To pick up changes you made to the site, call refresh_browser instead of "reload".',
	{
		action: Type.Enum( [ ...TAB_ACTIONS ] ),
		site: SITE,
		kind: Type.Optional( Type.Enum( [ ...UI_TAB_KINDS ], { description: 'For "open".' } ) ),
		path: Type.Optional(
			Type.String( {
				description: 'A path on the site, starting with "/". For "open" and "navigate".',
			} )
		),
		tab_id: Type.Optional( Type.String( { description: 'A tab id from ui_state.' } ) ),
		all: Type.Optional( Type.Boolean( { description: 'For "close": every tab.' } ) ),
		background: Type.Optional(
			Type.Boolean( { description: 'For "open": keep the selected tab in front.' } )
		),
	},
	async ( args, { host, signal } ) => {
		const site = await siteId( host, args.site );
		switch ( args.action ) {
			case 'open':
				return control(
					host,
					{
						type: 'tabs.open',
						siteId: site,
						kind: args.kind,
						path: args.path,
						background: args.background,
					},
					signal
				);
			case 'close':
				return control(
					host,
					{
						type: 'tabs.close',
						siteId: site,
						tabIds: args.tab_id ? [ args.tab_id ] : undefined,
						all: args.all,
					},
					signal
				);
			case 'focus':
				return control(
					host,
					{ type: 'tabs.focus', siteId: site, tabId: required( args.tab_id, 'tab_id', 'focus' ) },
					signal
				);
			case 'navigate':
				return control(
					host,
					{
						type: 'tabs.navigate',
						siteId: site,
						tabId: args.tab_id,
						path: required( args.path, 'path', 'navigate' ),
					},
					signal
				);
			default:
				return control( host, { type: 'tabs.browser', command: args.action }, signal );
		}
	},
	{
		promptSnippet: 'Open, close, focus and navigate the tabs beside the chat',
		annotations: LOCAL_CHANGE,
	}
);

const NAVIGATION_TARGETS = [
	'site',
	'chat',
	'new_chat',
	'settings',
	'add_site',
	'close_dialogs',
] as const;

const uiNavigateTool = defineTool(
	'ui_navigate',
	'Takes the Studio app to another screen, as the user would. The user watches the app change, and leaving this chat takes them away from your reply, so use it only when they ask to go somewhere. ' +
		'"site" opens `site`. "chat" opens the chat `chat_id` (from ui_chats). "new_chat" starts an empty chat on `site`. ' +
		'"settings" opens the settings dialog on `section`, with `site` for a site’s own settings and `focus` for the id of one setting’s row; an id that is not a section answers with the sections there are. ' +
		'"add_site" opens the Add site dialog. "close_dialogs" closes settings and Add site.',
	{
		to: Type.Enum( [ ...NAVIGATION_TARGETS ] ),
		site: SITE,
		chat_id: Type.Optional( Type.String( { description: 'For "chat".' } ) ),
		section: Type.Optional( Type.String( { description: 'For "settings": a section id.' } ) ),
		focus: Type.Optional( Type.String( { description: 'For "settings": a setting’s key.' } ) ),
	},
	async ( args, { host, signal } ) => {
		const site = await siteId( host, args.site );
		switch ( args.to ) {
			case 'site':
				return control(
					host,
					{ type: 'navigate', to: 'site', siteId: required( site, 'site', 'site' ) },
					signal
				);
			case 'chat':
				return control(
					host,
					{
						type: 'navigate',
						to: 'chat',
						sessionId: required( args.chat_id, 'chat_id', 'chat' ),
					},
					signal
				);
			case 'new_chat':
				return control( host, { type: 'navigate', to: 'new-chat', siteId: site }, signal );
			case 'settings':
				return control(
					host,
					{
						type: 'navigate',
						to: 'settings',
						section: args.section,
						siteId: site,
						focus: args.focus,
					},
					signal
				);
			case 'add_site':
				return control( host, { type: 'navigate', to: 'add-site' }, signal );
			default:
				return control( host, { type: 'navigate', to: 'close-dialogs' }, signal );
		}
	},
	{
		promptSnippet: 'Take the Studio app to a site, a chat, settings or the Add site dialog',
		annotations: LOCAL_CHANGE,
	}
);

const uiLayoutTool = defineTool(
	'ui_layout',
	'Opens or closes the panel beside the chat, as the user would, or makes it fill the window ("fullscreen", which hides the chat). Use it when the user asks for it.',
	{ panel: Type.Enum( [ ...UI_PANEL_STATES ] ) },
	async ( args, { host, signal } ) =>
		control( host, { type: 'layout.set', panel: args.panel }, signal ),
	{ promptSnippet: 'Open, close or enlarge the panel beside the chat', annotations: LOCAL_CHANGE }
);

const CHAT_ACTIONS = [
	'list',
	'archive',
	'unarchive',
	'rename',
	'mark_read',
	'mark_unread',
] as const;

const uiChatsTool = defineTool(
	'ui_chats',
	'Lists the chats in the Studio app and tidies them, as the user would from a chat’s menu. "list" returns each chat’s id, title, site and state, for `site` or for every site; pass `archived` to see the archived ones. ' +
		'"archive" and "unarchive" move `chat_id` out of and back into the sidebar: an archived chat keeps its messages, and a chat that is running, this one included, can’t be archived. "rename" gives it `title`. "mark_read" and "mark_unread" set its unread mark. ' +
		'Sites have no archive: site_delete removes one.',
	{
		action: Type.Enum( [ ...CHAT_ACTIONS ] ),
		chat_id: Type.Optional( Type.String( { description: 'A chat id from "list".' } ) ),
		site: Type.Optional(
			Type.String( { description: 'For "list": the name or path of a site.' } )
		),
		archived: Type.Optional( Type.Boolean( { description: 'For "list": the archived chats.' } ) ),
		title: Type.Optional( Type.String( { description: 'For "rename".' } ) ),
	},
	async ( args, { host, signal } ) => {
		if ( args.action === 'list' ) {
			return control(
				host,
				{
					type: 'chats.list',
					siteId: await siteId( host, args.site ),
					archived: args.archived,
				},
				signal
			);
		}
		const sessionId = required( args.chat_id, 'chat_id', args.action );
		const patch =
			args.action === 'rename'
				? { title: required( args.title, 'title', 'rename' ) }
				: args.action === 'archive' || args.action === 'unarchive'
				? { archived: args.action === 'archive' }
				: { unread: args.action === 'mark_unread' };
		return control( host, { type: 'chats.update', sessionId, patch }, signal );
	},
	{
		promptSnippet: 'List, archive, rename and mark the chats in the Studio app',
		annotations: LOCAL_CHANGE,
		readsOnly: ( args ) => args.action === 'list',
	}
);

const uiOpenInTool = defineTool(
	'ui_open_in',
	'Opens a site outside the Studio app, as its "Open in" menu does: in the user’s terminal, their code editor, the file manager ("folder") or their web browser. It only opens the app: it can’t type in it or close it.',
	{
		destination: Type.Enum( [ ...UI_OPEN_IN_DESTINATIONS ] ),
		site: SITE,
	},
	async ( args, { host, signal } ) =>
		control(
			host,
			{
				type: 'site.open-in',
				siteId: await siteId( host, args.site ),
				destination: args.destination,
			},
			signal
		),
	{
		promptSnippet: 'Open a site in the user’s terminal, editor, file manager or browser',
		annotations: LOCAL_CHANGE,
	}
);

// The user approves a change to a setting that guards the agent or records their consent,
// whatever their Auto setting says.
async function approveGuardedSettings(
	onAskUser: AskUserHandler | undefined,
	changes: Record< string, unknown >
): Promise< void > {
	const guarded = Object.keys( changes ).filter( isGuardedUiSetting );
	if ( ! guarded.length ) {
		return;
	}
	if ( ! onAskUser ) {
		throw new Error(
			`Only the user can change ${ guarded.join(
				', '
			) }. Open it for them with ui_navigate ("settings" with \`focus\`).`
		);
	}
	const question = __( 'Change protected settings' );
	const approve = __( 'Approve' );
	const answers = await onAskUser( [
		{
			question,
			options: [
				{ label: approve, description: '' },
				{ label: __( 'Decline' ), description: '' },
			],
			confirmation: {
				details: guarded.map( ( key ) =>
					sprintf(
						/* translators: 1: the setting's key, 2: its new value */
						__( '%1$s: %2$s' ),
						key,
						JSON.stringify( changes[ key ] )
					)
				),
			},
		},
	] );
	if ( answers[ question ] !== approve ) {
		throw new Error(
			`Not approved. The user answered: "${
				answers[ question ] ?? ''
			}". Nothing was changed. Do not change these settings another way.`
		);
	}
}

function createUiSettingsTool( onAskUser: AskUserHandler | undefined ) {
	return defineTool(
		'ui_settings',
		'Reads and changes the Studio app’s settings in its config file. "get" returns every setting you can change with its key, its value and, where it takes one of a few values, its options. Call it before "set". ' +
			'"set" saves `changes`, an object of keys and new values; null clears a setting back to its default. The app shows the new values at once: do not open the settings dialog to change one, and do not edit the config file yourself. Change only what the user asked for. ' +
			`The user approves a card before ${ UI_GUARDED_SETTINGS.join(
				', '
			) } or an experimental feature changes, because they guard what you can do or record their consent: never ask for one of them unless the user asked for that change in this chat.`,
		{
			action: Type.Enum( [ 'get', 'set' ] ),
			changes: Type.Optional(
				Type.Record( Type.String(), Type.Unknown(), {
					description: 'For "set": the settings to change, by key.',
				} )
			),
		},
		async ( args, { host } ) => {
			const settings = host.ui?.settings;
			if ( ! settings ) {
				throw new Error( 'No Studio app shows this chat, so there are no settings to change.' );
			}
			const preferences = await settings.read();
			if ( args.action === 'get' ) {
				return textResult( JSON.stringify( { settings: describeSettings( preferences ) } ) );
			}
			const changes = required( args.changes, 'changes', 'set' );
			const keys = Object.keys( changes );
			if ( ! keys.length ) {
				throw new Error( '`changes` is empty.' );
			}
			const patches = toPreferencePatches( changes, preferences.experimentalFeatures );
			await approveGuardedSettings( onAskUser, changes );
			await settings.write( patches, keys );
			return textResult( JSON.stringify( { changed: keys } ) );
		},
		{
			promptSnippet: 'Read and change the Studio app’s settings',
			annotations: LOCAL_CHANGE,
			readsOnly: ( args ) => args.action === 'get',
		}
	);
}

// The tools that drive the Studio app showing the chat. Only a host whose UI can be
// controlled gets them: a terminal session and `studio mcp` have no app to drive.
export function createUiControlTools( {
	onAskUser,
	settings,
}: {
	onAskUser?: AskUserHandler;
	// The host can read and save the app's settings.
	settings?: boolean;
} = {} ): StudioToolDefinition[] {
	return [
		uiStateTool,
		uiTabsTool,
		uiNavigateTool,
		uiLayoutTool,
		uiChatsTool,
		uiOpenInTool,
		...( settings ? [ createUiSettingsTool( onAskUser ) ] : [] ),
	] as StudioToolDefinition[];
}
