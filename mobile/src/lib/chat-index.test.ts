import { beforeEach, expect, it, vi } from 'vitest';
import { chatIndexFor } from './chat-index';
import { conversationAccess, getMessages, OutdatedSiteError } from './conversations';
import type { WpcomSite } from './wpcom-sites';

const { fetch, getItemAsync } = vi.hoisted( () => ( {
	fetch: vi.fn< typeof globalThis.fetch >(),
	getItemAsync: vi.fn(),
} ) );
vi.mock( '@react-native-async-storage/async-storage', () => ( { default: {} } ) );
vi.mock( 'expo/fetch', () => ( { fetch } ) );
vi.mock( 'expo-crypto', () => ( {} ) );
vi.mock( 'expo-web-browser', () => ( {} ) );
vi.mock( 'expo-secure-store', () => ( { getItemAsync } ) );

const site: WpcomSite = {
	provider: 'wpcom',
	accountId: 1,
	id: 2,
	name: 'Example',
	host: 'example.wordpress.com',
};
const url = 'https://public-api.wordpress.com/wpcom/v2/sites/2/ai/agent/site-agent/conversations';
const headers = { Authorization: 'Bearer example-token', Accept: 'application/json' };

beforeEach( () => {
	vi.resetAllMocks();
	getItemAsync.mockResolvedValue(
		JSON.stringify( { id: site.accountId, token: 'example-token', expiresAt: 4_102_444_800_000 } )
	);
} );

it( 'lists saved WordPress.com chats and uses the session ID to fetch a missing title', async () => {
	const older = {
		session_id: 'older',
		agent_slug: 'site-agent',
		scope: 'user',
		title: ' Saved title ',
		message_count: 1,
		last_activity_at: '2026-01-01 12:00:00',
	};
	const newer = {
		...older,
		session_id: 'newer',
		title: ' ',
		last_activity_at: '2026-01-02 12:00:00',
		metadata: { runtime_conversation: 'u1-0123456789abcdef0123456789abcdef' },
	};
	fetch.mockResolvedValueOnce( Response.json( { sessions: [ older, newer ] } ) );
	fetch.mockResolvedValueOnce(
		Response.json( {
			session: { messages: [ { id: 1, role: 'user', content: '  First\n prompt ' } ] },
		} )
	);
	const { signal } = new AbortController();

	expect( await chatIndexFor( site ).list( signal ) ).toEqual( [
		{
			session: newer,
			contextId: newer.metadata.runtime_conversation,
			title: 'First prompt',
			lastActivity: newer.last_activity_at,
		},
		{
			session: older,
			contextId: older.session_id,
			title: 'Saved title',
			lastActivity: older.last_activity_at,
		},
	] );
	expect( fetch ).toHaveBeenCalledTimes( 2 );
	expect( fetch ).toHaveBeenNthCalledWith(
		1,
		`${ url }?limit=50`,
		expect.objectContaining( { method: 'GET', headers, signal, redirect: 'error' } )
	);
	expect( fetch ).toHaveBeenNthCalledWith(
		2,
		`${ url }/newer?cursor=0&limit=1`,
		expect.objectContaining( { method: 'GET', headers, signal, redirect: 'error' } )
	);
} );

it( 'reads a WordPress.com history page and encodes the session ID in the URL', async () => {
	const messages = [ { id: 1, role: 'assistant', content: 'Hello' } ];
	fetch.mockResolvedValueOnce( Response.json( { session: { messages } } ) );
	const access = await conversationAccess( site );

	expect( await getMessages( access, 'saved/session', 0, 100 ) ).toEqual( messages );
	expect( fetch ).toHaveBeenCalledWith(
		`${ url }/saved%2Fsession?cursor=0&limit=100`,
		expect.objectContaining( { method: 'GET', headers } )
	);
} );

it( 'still reads self-hosted history through the Agents API ability with Basic auth', async () => {
	const origin = 'https://self-hosted.example';
	getItemAsync.mockResolvedValueOnce( JSON.stringify( { user_login: 'user', password: 'pass' } ) );
	const messages = [ { id: 1, role: 'assistant', content: 'Hello' } ];
	fetch.mockResolvedValueOnce( Response.json( { session: { messages } } ) );
	const access = await conversationAccess( {
		origin,
		cardUrl: `${ origin }/.well-known/agent-card.json`,
		name: 'Self-hosted example',
	} );

	expect( await getMessages( access, 'saved-session', 0, 50 ) ).toEqual( messages );
	expect( fetch ).toHaveBeenCalledWith(
		`${ origin }/wp-json/wp-abilities/v1/abilities/agents/get-conversation-session/run`,
		expect.objectContaining( {
			method: 'POST',
			headers: expect.objectContaining( { Authorization: 'Basic dXNlcjpwYXNz' } ),
			body: JSON.stringify( { input: { session_id: 'saved-session', cursor: 0, limit: 50 } } ),
		} )
	);
} );

it( 'reports a WordPress.com 501 as outdated for both listing and loading chats', async () => {
	fetch.mockResolvedValueOnce( new Response( null, { status: 501 } ) );
	await expect( chatIndexFor( site ).list() ).rejects.toBeInstanceOf( OutdatedSiteError );

	fetch.mockResolvedValueOnce( new Response( null, { status: 501 } ) );
	const access = await conversationAccess( site );
	await expect( getMessages( access, 'newer', 0, 100 ) ).rejects.toBeInstanceOf(
		OutdatedSiteError
	);
} );

it( 'reports when the WordPress.com site agent does not answer the signed-in account', async () => {
	fetch.mockResolvedValueOnce( new Response( null, { status: 403 } ) );
	await expect( chatIndexFor( site ).list() ).rejects.toThrow(
		'does not answer your WordPress.com account'
	);
} );
