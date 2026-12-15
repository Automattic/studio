import { beforeEach, expect, it, vi } from 'vitest';
import { activatePreviewTheme } from './preview-theme';

const req = vi.hoisted( () => ( { get: vi.fn(), post: vi.fn() } ) );
vi.mock( '@studio/providers/wpcom/browser', () => ( { wpcomClient: () => ( { req } ) } ) );
beforeEach( () => {
	req.post.mockReset().mockResolvedValue( {} );
	req.get.mockReset().mockResolvedValue( { id: 'lather' } );
} );

it( 'installs, activates and verifies the theme on the newly allocated site', async () => {
	await activatePreviewTheme( 'token', 42, 'lather' );
	const active = { apiNamespace: 'rest/v1.1', path: '/sites/42/themes/mine' };
	expect( req.post ).toHaveBeenNthCalledWith( 1, {
		...active,
		path: '/sites/42/themes/lather/install',
	} );
	expect( req.post ).toHaveBeenNthCalledWith( 2, { ...active, body: { theme: 'lather' } } );
	expect( req.get ).toHaveBeenCalledExactlyOnceWith( active );
} );

it( 'can activate a previously installed theme', async () => {
	req.post.mockRejectedValueOnce( { code: 'theme_already_installed' } );
	req.get.mockResolvedValueOnce( { stylesheet: 'pub/lather' } );
	await activatePreviewTheme( 'token', 42, 'lather' );
	expect( req.post ).toHaveBeenCalledTimes( 2 );
} );

it( 'stops when the new preview is still using its default theme', async () => {
	req.get.mockResolvedValueOnce( { id: 'twentytwentyfive' } );
	await expect( activatePreviewTheme( 'token', 42, 'lather' ) ).rejects.toThrow(
		'did not confirm'
	);
} );

it( 'reports an existing preview if activation fails', async () => {
	req.post.mockResolvedValueOnce( {} ).mockRejectedValueOnce( new Error( 'Unavailable' ) );
	await expect( activatePreviewTheme( 'token', 42, 'lather' ) ).rejects.toThrow(
		'preview was created'
	);
} );

it( 'installs a WordPress.com-only theme with its catalog suffix and activates the plain slug', async () => {
	req.post.mockRejectedValueOnce( { code: 'install_error' } );
	await activatePreviewTheme( 'token', 42, 'lather' );
	expect( req.post ).toHaveBeenNthCalledWith(
		2,
		expect.objectContaining( { path: '/sites/42/themes/lather-wpcom/install' } )
	);
	expect( req.post ).toHaveBeenNthCalledWith(
		3,
		expect.objectContaining( { body: { theme: 'lather' } } )
	);
	expect( req.get ).toHaveBeenCalledOnce();
} );

it( 'distinguishes a failed install from an activation error', async () => {
	req.post.mockRejectedValue( { code: 'install_error' } );
	await expect( activatePreviewTheme( 'token', 42, 'lather' ) ).rejects.toThrow(
		'could not install'
	);
	expect( req.post ).toHaveBeenCalledTimes( 2 );
	expect( req.get ).not.toHaveBeenCalled();
} );
