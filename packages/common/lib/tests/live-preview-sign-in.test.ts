import { expect, it, vi } from 'vitest';

import { mintLivePreviewSignIn, signInLivePreview } from '../../sites/live-preview-sign-in';
import type { ExecuteCliCommand } from '../cli-process';
import type { LiveSiteAccess } from '@studio/providers';

const session = {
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

it( 'mints preview cookies with WP-CLI on the live site', async () => {
	const live = {
		wpCli: vi.fn().mockResolvedValue( {
			exitCode: 0,
			stdout: `${ JSON.stringify( session ) }\n`,
			stderr: '',
		} ),
	} as unknown as LiveSiteAccess;

	await expect( mintLivePreviewSignIn( live ) ).resolves.toEqual( session );
	expect( live.wpCli ).toHaveBeenCalledWith( [
		'eval',
		expect.stringContaining( 'LOGGED_IN_COOKIE' ),
	] );
} );

it( 'runs `studio code preview-sign-in` for the remote site', async () => {
	const execute = vi.fn( () => {
		throw new Error( 'ran' );
	} ) as unknown as ExecuteCliCommand;
	await expect( signInLivePreview( execute, 'wpcom:42' ) ).rejects.toThrow( 'ran' );
	expect( execute ).toHaveBeenCalledWith(
		[ 'code', 'preview-sign-in', 'wpcom:42' ],
		expect.anything()
	);
} );
