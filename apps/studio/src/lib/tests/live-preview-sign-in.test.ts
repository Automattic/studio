import { session } from 'electron';
import { signInLivePreview as mintLivePreviewSignIn } from '@studio/common/sites/live-preview-sign-in';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applyLivePreviewCookies, signInLivePreview } from '../live-preview-sign-in';
import type { IpcMainInvokeEvent } from 'electron';

const cookiesSet = vi.fn().mockResolvedValue( undefined );

vi.mock( 'electron', () => ( {
	session: {
		fromPartition: vi.fn( () => ( { cookies: { set: cookiesSet } } ) ),
	},
} ) );

vi.mock( '@studio/common/sites/live-preview-sign-in', async () => {
	const actual = await vi.importActual<
		typeof import('@studio/common/sites/live-preview-sign-in')
	>( '@studio/common/sites/live-preview-sign-in' );
	return { ...actual, signInLivePreview: vi.fn() };
} );

vi.mock( 'src/modules/cli/lib/execute-command', () => ( { executeCliCommand: vi.fn() } ) );

const signIn = {
	url: 'https://example.wpcomstaging.com/',
	cookies: [
		{
			name: 'wordpress_logged_in_abc',
			value: 'admin|1|token|hash',
			path: '/',
			expiration: 1_800_000_000,
		},
	],
};

beforeEach( () => {
	cookiesSet.mockClear();
	vi.mocked( mintLivePreviewSignIn ).mockReset();
} );

describe( 'live preview sign-in', () => {
	it( 'sets the minted cookies on the shared preview session', async () => {
		await applyLivePreviewCookies( signIn );
		expect( session.fromPartition ).toHaveBeenCalledWith( 'persist:site-preview' );
		expect( cookiesSet ).toHaveBeenCalledWith( {
			url: signIn.url,
			name: 'wordpress_logged_in_abc',
			value: 'admin|1|token|hash',
			path: '/',
			secure: true,
			httpOnly: true,
			expirationDate: 1_800_000_000,
		} );
	} );

	it( 'signs the Desktop preview in and reports signed-in', async () => {
		vi.mocked( mintLivePreviewSignIn ).mockResolvedValue( signIn );
		await expect( signInLivePreview( {} as IpcMainInvokeEvent, 'wpcom:42' ) ).resolves.toBe(
			'signed-in'
		);
		expect( mintLivePreviewSignIn ).toHaveBeenCalledWith( expect.anything(), 'wpcom:42' );
		expect( cookiesSet ).toHaveBeenCalledOnce();
	} );

	it( 'leaves the preview signed out when the site cannot be reached', async () => {
		vi.mocked( mintLivePreviewSignIn ).mockResolvedValue( null );
		await expect( signInLivePreview( {} as IpcMainInvokeEvent, 'wpcom:42' ) ).resolves.toBeNull();
		expect( cookiesSet ).not.toHaveBeenCalled();
	} );
} );
