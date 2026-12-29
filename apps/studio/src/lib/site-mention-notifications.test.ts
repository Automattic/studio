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
const poll = ( ...mentions: ( typeof old )[] ) =>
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
