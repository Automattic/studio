import {
	describeSettings,
	isGuardedUiSetting,
	toPreferencePatches,
	UI_GUARDED_SETTINGS,
} from '@studio/agent/core/ui-settings';
import {
	UI_BROWSER_COMMANDS,
	UI_OPEN_IN_DESTINATIONS,
	UI_TAB_KINDS,
	UI_TERMINAL_TAB_KIND,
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

const createUiStateTool = ( terminals: boolean ) =>
	defineTool(
		'ui_state',
		'Reads what the Studio app shows right now: the site and chat on screen, whether the sidebar and the panel beside the chat are open, the panel’s tabs with their ids, and the settings section that is open. Call it before you close, focus, navigate or rename a tab, to get its id.' +
			( terminals
				? ' A terminal tab also has a `terminalId`, which the terminal tools take as `terminal`.'
				: '' ),
		{},
		async ( _args, { host, signal } ) => control( host, { type: 'state.get' }, signal ),
		{
			promptSnippet: 'Read what the Studio app shows: site, chat, panel and tabs',
			annotations: READ_ONLY,
		}
	);

const TAB_ACTIONS = [
	'open',
	'close',
	'focus',
	'navigate',
	'rename',
	...UI_BROWSER_COMMANDS,
] as const;

const TAB_KINDS = Type.Enum( [ ...UI_TAB_KINDS ], { description: 'For "open".' } );
const TAB_KINDS_WITH_TERMINAL = Type.Enum( [ ...UI_TAB_KINDS, UI_TERMINAL_TAB_KIND ], {
	description: 'For "open".',
} );

const createUiTabsTool = ( terminals: boolean ) =>
	defineTool(
		'ui_tabs',
		'Opens, closes, focuses, navigates and renames the tabs of the panel beside the chat, as the user would. The tabs are those of the site on screen: you can’t show another site, because that would take the user out of this chat. The user watches the app change, so use it when they ask to see or arrange something, not as a step of other work. ' +
			'"open" adds a tab: `kind` picks the site (frontend), WP Admin (admin), WP Admin as the Staff account of a site with a curated admin (staff), the database, the email log (email) or the design system (design), and `path` a page of the site, such as "/about/" or "/wp-admin/plugins.php". It opens the panel. A stopped site has no tabs: start it with site_start first. ' +
			( terminals
				? '`kind` "terminal" opens a terminal tab instead, with a shell in the site’s folder for the user to type in; ui_state gives its `terminalId`. To run a command yourself, use terminal_run. '
				: '' ) +
			'"close" closes `tab_id`, the selected tab without it, or every tab with `all`; closing the last tab closes the panel. "focus" selects `tab_id`. "navigate" moves `tab_id`, or the selected tab, to `path`. ' +
			( terminals
				? 'Closing a terminal tab ends what runs in it, and a terminal tab can’t navigate. '
				: '' ) +
			'"rename" names `tab_id`, or the selected tab, `title`, which stays whatever page the tab shows; an empty `title` brings the page’s own title back. ' +
			'"back", "forward" and "reload" act on the selected tab. To pick up changes you made to the site, call refresh_browser instead of "reload".',
		{
			action: Type.Enum( [ ...TAB_ACTIONS ] ),
			kind: Type.Optional( terminals ? TAB_KINDS_WITH_TERMINAL : TAB_KINDS ),
			path: Type.Optional(
				Type.String( {
					description: 'A path on the site, starting with "/". For "open" and "navigate".',
				} )
			),
			tab_id: Type.Optional( Type.String( { description: 'A tab id from ui_state.' } ) ),
			title: Type.Optional( Type.String( { description: 'For "rename".' } ) ),
			all: Type.Optional( Type.Boolean( { description: 'For "close": every tab.' } ) ),
			background: Type.Optional(
				Type.Boolean( { description: 'For "open": keep the selected tab in front.' } )
			),
		},
		async ( args, { host, signal } ) => {
			switch ( args.action ) {
				case 'open':
					return control(
						host,
						{
							type: 'tabs.open',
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
							tabIds: args.tab_id ? [ args.tab_id ] : undefined,
							all: args.all,
						},
						signal
					);
				case 'focus':
					return control(
						host,
						{ type: 'tabs.focus', tabId: required( args.tab_id, 'tab_id', 'focus' ) },
						signal
					);
				case 'navigate':
					return control(
						host,
						{
							type: 'tabs.navigate',
							tabId: args.tab_id,
							path: required( args.path, 'path', 'navigate' ),
						},
						signal
					);
				case 'rename':
					if ( args.title === undefined ) {
						throw new Error( '`title` is required for "rename".' );
					}
					return control(
						host,
						{ type: 'tabs.rename', tabId: args.tab_id, name: args.title },
						signal
					);
				default:
					return control( host, { type: 'tabs.browser', command: args.action }, signal );
			}
		},
		{
			promptSnippet: 'Open, close, focus, navigate and rename the tabs beside the chat',
			annotations: LOCAL_CHANGE,
		}
	);

const DIALOG_ACTIONS = [ 'open_settings', 'open_add_site', 'close' ] as const;

const uiDialogsTool = defineTool(
	'ui_dialogs',
	'Opens the settings dialog or the Add site dialog over the chat, or closes them. The chat stays on screen behind the dialog. Use it only when the user asks to see one: ui_settings changes a setting with no dialog. ' +
		'"open_settings" opens the settings on `section`, with `site` for a site’s own settings and `focus` for the key of one setting’s row; an id that is not a section answers with the sections there are. ' +
		'"open_add_site" opens the Add site dialog. "close" closes both.',
	{
		action: Type.Enum( [ ...DIALOG_ACTIONS ] ),
		site: SITE,
		section: Type.Optional( Type.String( { description: 'For "open_settings": a section id.' } ) ),
		focus: Type.Optional( Type.String( { description: 'For "open_settings": a setting’s key.' } ) ),
	},
	async ( args, { host, signal } ) => {
		switch ( args.action ) {
			case 'open_settings':
				return control(
					host,
					{
						type: 'dialogs.open',
						dialog: 'settings',
						section: args.section,
						siteId: await siteId( host, args.site ),
						focus: args.focus,
					},
					signal
				);
			case 'open_add_site':
				return control( host, { type: 'dialogs.open', dialog: 'add-site' }, signal );
			default:
				return control( host, { type: 'dialogs.close' }, signal );
		}
	},
	{
		promptSnippet: 'Open or close the settings and Add site dialogs',
		annotations: LOCAL_CHANGE,
	}
);

const LAYOUT_ACTIONS = [
	'open_panel',
	'close_panel',
	'show_sidebar',
	'hide_sidebar',
	'collapse_sites',
	'pin_site',
	'unpin_site',
] as const;

const uiLayoutTool = defineTool(
	'ui_layout',
	'Arranges the Studio app’s window, as the user would. Use it when the user asks for it. ' +
		'"open_panel" and "close_panel" act on the panel beside the chat; you can’t make it fill the window, because that hides the chat. ' +
		'"show_sidebar" and "hide_sidebar" act on the list of sites and chats, and "collapse_sites" folds the chats of every site in it. ' +
		'"pin_site" keeps `site` at the top of the sidebar, and "unpin_site" puts it back. ui_chats pins a chat.',
	{ action: Type.Enum( [ ...LAYOUT_ACTIONS ] ), site: SITE },
	async ( args, { host, signal } ) => {
		switch ( args.action ) {
			case 'open_panel':
			case 'close_panel':
				return control(
					host,
					{ type: 'layout.set', panel: args.action === 'open_panel' ? 'open' : 'closed' },
					signal
				);
			case 'show_sidebar':
			case 'hide_sidebar':
				return control(
					host,
					{ type: 'sidebar.set-open', open: args.action === 'show_sidebar' },
					signal
				);
			case 'collapse_sites':
				return control( host, { type: 'sidebar.collapse-sites' }, signal );
			default:
				return control(
					host,
					{
						type: 'site.pin',
						siteId: await siteId( host, args.site ),
						pinned: args.action === 'pin_site',
					},
					signal
				);
		}
	},
	{
		promptSnippet: 'Show or hide the panel and the sidebar, and pin a site',
		annotations: LOCAL_CHANGE,
	}
);

const CHAT_ACTIONS = [
	'list',
	'archive',
	'unarchive',
	'rename',
	'mark_read',
	'mark_unread',
	'pin',
	'unpin',
] as const;

const uiChatsTool = defineTool(
	'ui_chats',
	'Lists the chats in the Studio app and tidies them, as the user would from a chat’s menu. "list" returns each chat’s id, title, site and state, for `site` or for every site; pass `archived` to see the archived ones. ' +
		'"archive" and "unarchive" move `chat_id` out of and back into the sidebar: an archived chat keeps its messages, and a chat that is running or on screen can’t be archived, because archiving it would take the user out of it. "rename" gives it `title`. "mark_read" and "mark_unread" set its unread mark. "pin" keeps it at the top of the sidebar, and "unpin" puts it back. ' +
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
				: args.action === 'pin' || args.action === 'unpin'
				? { pinned: args.action === 'pin' }
				: { unread: args.action === 'mark_unread' };
		return control( host, { type: 'chats.update', sessionId, patch }, signal );
	},
	{
		promptSnippet: 'List, archive, rename, pin and mark the chats in the Studio app',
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
			) }. Open it for them with ui_dialogs ("open_settings" with \`focus\`).`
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
	terminals = false,
}: {
	onAskUser?: AskUserHandler;
	// The host can read and save the app's settings.
	settings?: boolean;
	// The app has terminal tabs for this chat's site.
	terminals?: boolean;
} = {} ): StudioToolDefinition[] {
	return [
		createUiStateTool( terminals ),
		createUiTabsTool( terminals ),
		uiDialogsTool,
		uiLayoutTool,
		uiChatsTool,
		uiOpenInTool,
		...( settings ? [ createUiSettingsTool( onAskUser ) ] : [] ),
	] as StudioToolDefinition[];
}
