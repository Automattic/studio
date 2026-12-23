// @vitest-environment node
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { bindTool, type AnyStudioAgentTool } from '@studio/agent/node';
import { readConfig } from '@studio/common/lib/config/store';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cliAgentHost } from 'cli/ai/host';
import { createLibraryTools } from 'cli/ai/runtimes/mcp/library';
import { runServedTool } from 'cli/ai/runtimes/mcp/served-tool';

vi.mock( 'cli/lib/daemon-client' );
vi.mock( 'cli/lib/i18n', () => ( { getAppLocale: async () => 'en' } ) );
// WordPress.com's `/me`, which checks a pasted token.
const me = vi.fn( async () => ( {
	ok: true,
	json: async () => ( { ID: 123, email: 'user@example.com', display_name: 'User' } ),
} ) );
let directory: string;
let tools: ReturnType< typeof createLibraryTools >;

beforeEach( async () => {
	directory = await fs.mkdtemp( path.join( os.tmpdir(), 'studio-mcp-auth-' ) );
	vi.stubEnv( 'DEV_CONFIG_DIR', directory );
	vi.stubGlobal( 'fetch', me );
	me.mockClear();
	tools = createLibraryTools( 'ui://studio/library.html' );
} );

afterEach( async () => {
	vi.unstubAllGlobals();
	vi.unstubAllEnvs();
	await fs.rm( directory, { force: true, recursive: true } );
} );

async function call( name: string, args: Record< string, unknown > = {} ) {
	const definition = tools.find( ( entry ) => entry.tool.name === name )!;
	return runServedTool( bindTool( definition.tool, cliAgentHost ) as AnyStudioAgentTool, args );
}

it( 'stores a pasted token and rejects one WordPress.com refuses', async () => {
	const start = await call( 'wpcom_login' );
	expect( String( start._meta?.url ) ).toContain( 'copy-oauth-token' );

	me.mockRejectedValueOnce( new Error( 'Rejected' ) );
	expect( await call( 'wpcom_login', { token: 'bad' } ) ).toMatchObject( { isError: true } );
	expect( ( await readConfig() ).providers.configs.wpcom ).toBeUndefined();

	expect( await call( 'wpcom_login', { token: 'good-token' } ) ).toMatchObject( {
		isError: false,
	} );
	expect( ( await readConfig() ).providers.configs.wpcom ).toMatchObject( { token: 'good-token' } );
	expect(
		tools.find( ( entry ) => entry.tool.name === 'wpcom_login' )?.listing._meta
	).toMatchObject( { ui: { visibility: [ 'app' ] } } );
} );
