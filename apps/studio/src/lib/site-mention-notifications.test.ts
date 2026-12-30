import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CONFIG_VERSION } from '@studio/common/lib/config/schema';
import { getConfigPath } from '@studio/common/lib/config/store';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { markDeeplinkListener, markStudioStarted } from 'src/lib/deeplink';
import { notifySiteMentions } from './site-mention-notifications';
import type { IpcMainInvokeEvent, WebContents } from 'electron';

const { notifications, window } = vi.hoisted( () => ( {
	notifications: vi.fn(),
	window: {
		isMinimized: vi.fn( () => true ),
		restore: vi.fn(),
		show: vi.fn(),
		focus: vi.fn(),
		isDestroyed: () => false,
		webContents: {
			isDestroyed: () => false,
			send: vi.fn(),
			getURL: vi.fn( () => 'file:///app/index.html#/' ),
		},
	},
} ) );

vi.unmock( 'proper-lockfile' );
vi.mock( 'atomically', async () => {
	const { readFile, writeFile } = await import( 'node:fs/promises' );
	return { readFile, writeFile };
} );

vi.mock( 'electron', () => ( {
	BrowserWindow: { getFocusedWindow: () => window },
	Notification: class {
		static isSupported = () => true;
		private click?: () => void;
		constructor( private options: { title: string; body: string } ) {}
		on( _event: string, listener: () => void ) {
			this.click = listener;
		}
		show() {
			notifications( this.options, this.click );
		}
	},
} ) );
vi.mock( 'src/main-window', () => ( {
	getMainWindow: async () => window,
	getExistingMainWindow: () => window,
} ) );
vi.mock( 'src/lib/deeplink/handlers/import-site', () => ( { handleImportSite: vi.fn() } ) );

let configDir: string;
beforeEach( () => {
	configDir = mkdtempSync( join( tmpdir(), 'studio-mentions-' ) );
	vi.stubEnv( 'DEV_CONFIG_DIR', configDir );
	writeFileSync( getConfigPath(), JSON.stringify( { version: CONFIG_VERSION } ) );
	window.webContents.getURL.mockReturnValue( 'file:///app/index.html#/' );
	markStudioStarted();
	markDeeplinkListener( window.webContents as unknown as WebContents );
} );

afterEach( () => {
	chatHidden = false;
	vi.unstubAllEnvs();
	rmSync( configDir, { recursive: true, force: true } );
} );

const old = {
	conversationId: 'chat',
	conversationTitle: 'Lunch',
	channel: { name: 'general' },
	messageId: 'old',
	author: { displayName: 'Rich' },
	preview: 'Hi!',
	createdAt: '2026-12-22T21:30:18Z',
	unseen: true,
};
const fresh = { ...old, messageId: 'new', createdAt: '2026-12-22T21:31:00Z' };
let chatHidden = false;
const poll = (
	...mentions: ( Omit< typeof old, 'channel' > & { channel: typeof old.channel | null } )[]
) =>
	notifySiteMentions( {} as IpcMainInvokeEvent, {
		siteId: 'wpcom:1',
		account: 1,
		chatHidden,
		mentions,
	} );

it.each( [
	[ 'file:///app/index.html#/', true, 1, false ],
	[ 'file:///app/index.html#/sites/wpcom%3A1/conversations/chat', true, 1, true ],
	[ 'file:///app/index.html#/sites/wpcom%3A1/conversations/chat', true, 0, false ],
	[ 'http://localhost:8080/sites/wpcom:1/conversations/chat', true, 0, false ],
	[ 'http://localhost:8080/#/sites/wpcom:1/conversations/chat', true, 0, false ],
	[ 'file:///app/index.html#/', false, 0, false ],
] as const )(
	'alerts for unseen mentions outside the focused chat (%s, unseen %s, %s alerts, covered by the preview %s)',
	async ( url, unseen, count, hidden ) => {
		chatHidden = hidden;
		await poll( old );
		expect( notifications ).not.toHaveBeenCalled();
		window.webContents.getURL.mockReturnValue( url );
		const batch = [ { ...fresh, unseen }, { ...fresh, unseen, messageId: 'another' }, old ];
		await Promise.all( [ poll( ...batch ), poll( ...batch ) ] );
		window.webContents.getURL.mockReturnValue( 'file:///app/index.html#/' );
		await poll( ...batch );
		expect( notifications ).toHaveBeenCalledTimes( count );
	}
);

const reply = { ...fresh, author: { displayName: 'Ledger' }, preview: 'The build is ready.' };
const pollReplies = ( ...replies: ( typeof reply )[] ) =>
	notifySiteMentions( {} as IpcMainInvokeEvent, {
		siteId: 'ssh:example',
		account: null,
		chatHidden: false,
		replies,
	} );

it( 'alerts once for a new finished reply, grouping replies in the same chat', async () => {
	await pollReplies( { ...reply, messageId: 'history', createdAt: old.createdAt } );
	expect( notifications ).not.toHaveBeenCalled();
	const batch = [ reply, { ...reply, messageId: 'another' } ];
	await pollReplies( ...batch );
	await pollReplies( ...batch );
	await pollReplies( { ...reply, createdAt: '2026-12-22T21:32:00Z' } );
	expect( notifications ).toHaveBeenCalledExactlyOnceWith(
		{ title: 'Ledger', body: 'The build is ready.' },
		expect.any( Function )
	);
	notifications.mock.calls[ 0 ][ 1 ]();
	await vi.waitFor( () =>
		expect( window.webContents.send ).toHaveBeenCalledWith( 'open-site-conversation', {
			siteId: 'ssh:example',
			conversationId: 'chat',
		} )
	);
} );

it.each( [ true, false ] )(
	'does not alert for a focused or seen reply (focused: %s)',
	async ( focused ) => {
		await pollReplies();
		if ( focused ) {
			window.webContents.getURL.mockReturnValue(
				'file:///app/index.html#/sites/ssh%3Aexample/conversations/chat'
			);
		}
		await pollReplies( { ...reply, unseen: focused } );
		window.webContents.getURL.mockReturnValue( 'file:///app/index.html#/' );
		await pollReplies( reply );
		expect( notifications ).not.toHaveBeenCalled();
	}
);

it.each( [ true, false ] )(
	'alerts once when both feeds contain the message (reply first: %s)',
	async ( replyFirst ) => {
		await poll();
		const sendReply = ( ...replies: ( typeof reply )[] ) =>
			notifySiteMentions( {} as IpcMainInvokeEvent, {
				siteId: 'wpcom:1',
				account: 1,
				chatHidden: false,
				replies,
			} );
		await sendReply();
		const mention = { ...fresh, channel: null, createdAt: '2026-12-22T21:30:59Z' };
		if ( replyFirst ) {
			await sendReply( reply );
			await poll( mention );
		} else {
			await poll( mention );
			await sendReply( reply );
		}
		expect( notifications ).toHaveBeenCalledTimes( 1 );
	}
);

it.each( [ true, false ] )(
	'claims a channel reply and mention with the same transcript ID once (reply first: %s)',
	async ( replyFirst ) => {
		await poll();
		const sendReply = () =>
			notifySiteMentions( {} as IpcMainInvokeEvent, {
				siteId: 'wpcom:1',
				account: 1,
				chatHidden: false,
				threadReplies: [ reply ],
			} );
		// Mention indexing and message creation can occur in different seconds.
		const sendMention = () => poll( { ...reply, createdAt: '2026-12-22T21:31:01Z' } );
		await ( replyFirst ? sendReply() : sendMention() );
		await ( replyFirst ? sendMention() : sendReply() );
		expect( notifications ).toHaveBeenCalledExactlyOnceWith(
			{ title: 'Ledger in #general', body: 'The build is ready.' },
			expect.any( Function )
		);
		notifications.mock.calls[ 0 ][ 1 ]();
		await vi.waitFor( () =>
			expect( window.webContents.send ).toHaveBeenCalledWith( 'open-site-conversation', {
				siteId: 'wpcom:1',
				conversationId: 'chat',
			} )
		);
	}
);

it( 'brings the window forward and opens the chat when the alert is clicked', async () => {
	await poll();
	await poll( fresh );
	expect( notifications ).toHaveBeenCalledWith(
		{ title: 'Rich in #general', body: 'Hi!' },
		expect.any( Function )
	);
	notifications.mock.calls[ 0 ][ 1 ]();
	await vi.waitFor( () =>
		expect( window.webContents.send ).toHaveBeenCalledWith( 'open-site-conversation', {
			siteId: 'wpcom:1',
			conversationId: 'chat',
		} )
	);
	expect( window.restore ).toHaveBeenCalled();
	expect( window.focus ).toHaveBeenCalled();
} );
