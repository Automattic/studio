import { dialog } from 'electron';
import { afterEach, expect, it, vi } from 'vitest';
import { sendIpcEventToRenderer } from 'src/ipc-utils';
import { handleAddSiteWithBlueprint } from '../handlers/add-site-with-blueprint';

vi.mock( 'electron', () => ( {
	dialog: { showMessageBox: vi.fn().mockResolvedValue( { response: 1 } ) },
	shell: { openPath: vi.fn() },
} ) );
vi.mock( 'src/ipc-utils', () => ( { sendIpcEventToRenderer: vi.fn() } ) );
vi.mock( 'src/logging', () => ( { getLogsFilePath: () => '/logs' } ) );
vi.mock( 'src/main-window', () => ( {
	getMainWindow: async () => ( { isMinimized: () => false, focus: vi.fn() } ),
} ) );

afterEach( () => {
	vi.clearAllMocks();
	vi.restoreAllMocks();
} );

function link( blueprintUrl: string ) {
	return new URL( `wp-studio://add-site?blueprint_url=${ encodeURIComponent( blueprintUrl ) }` );
}

it( 'opens a Blueprint from an HTTPS link', async () => {
	vi.spyOn( globalThis, 'fetch' ).mockResolvedValue( new Response( '{"landingPage":"/shop"}' ) );
	await handleAddSiteWithBlueprint( link( 'https://example.com/blueprint.json' ) );
	expect( sendIpcEventToRenderer ).toHaveBeenCalledWith( 'add-site-with-blueprint', {
		blueprint: { landingPage: '/shop' },
		source: 'https://example.com/blueprint.json',
	} );
} );

it( 'refuses a link over HTTP without downloading it', async () => {
	const fetchSpy = vi.spyOn( globalThis, 'fetch' );
	await handleAddSiteWithBlueprint( link( 'http://127.0.0.1:8000/bp.json' ) );
	expect( fetchSpy ).not.toHaveBeenCalled();
	expect( dialog.showMessageBox ).toHaveBeenCalled();
	expect( sendIpcEventToRenderer ).not.toHaveBeenCalled();
} );

it( 'stops an endless response instead of reading it into memory', async () => {
	const chunk = new Uint8Array( 1024 * 1024 );
	vi.spyOn( globalThis, 'fetch' ).mockResolvedValue(
		new Response( new ReadableStream( { pull: ( controller ) => controller.enqueue( chunk ) } ) )
	);
	await handleAddSiteWithBlueprint( link( 'https://example.com/endless.json' ) );
	expect( dialog.showMessageBox ).toHaveBeenCalled();
	expect( sendIpcEventToRenderer ).not.toHaveBeenCalled();
} );
