import { spawnSync } from 'node:child_process';
import { readAuthToken } from '@studio/common/lib/auth-token';
import { expect, it, vi } from 'vitest';
import {
	resolveSiteBotApproval,
	runLocalSiteAbility,
	saveSiteBotReply,
} from 'cli/ai/local-site-agent';
import { runWpCliCommand } from 'cli/lib/run-wp-cli-command';
import type { ConfigSite } from '@studio/common/lib/config/schema';

vi.mock( 'cli/lib/run-wp-cli-command', () => ( { runWpCliCommand: vi.fn() } ) );
vi.mock( '@studio/common/lib/auth-token', () => ( { readAuthToken: vi.fn() } ) );

// Run the eval as written with a minimal WordPress user API, when PHP is installed.
const hasPhp = spawnSync( 'php', [ '-v' ] ).status === 0;
const account = {
	accessToken: 'token',
	id: 1,
	email: 'dana@example.test',
	displayName: "Dana O'Neil",
	expirationTime: 1,
	expiresIn: 1,
};
it.each( [
	[ 'replaces the default name', 'admin', account, account.displayName ],
	[ 'keeps a chosen name', 'Site Owner', account, 'Site Owner' ],
	[ 'leaves the site alone when signed out', 'admin', null, 'admin' ],
] as const )( '%s', async ( description, initialName, token, expectedName ) => {
	const site = { id: description, path: '/site' } as ConfigSite;
	vi.mocked( readAuthToken ).mockResolvedValue( token );
	const wp = vi
		.mocked( runWpCliCommand )
		.mockClear()
		.mockResolvedValue( {
			response: { exitCode: Promise.resolve( 0 ), stdoutText: Promise.resolve( '{}' ) },
			[ Symbol.dispose ]: () => {},
		} as unknown as Awaited< ReturnType< typeof runWpCliCommand > > );
	await Promise.all( [
		saveSiteBotReply( site, 'bot', 'chat', 'Hello', 'Hi' ),
		saveSiteBotReply( site, 'bot', 'chat', 'Again', 'Hi' ),
	] );
	expect( wp ).toHaveBeenCalledTimes( token ? 3 : 2 );
	if ( token ) {
		const [ , [ command, php ], options ] = wp.mock.calls[ 0 ];
		expect( command ).toBe( 'eval' );
		expect( php ).not.toContain( token.displayName );
		expect( options?.env ).toEqual( {
			STUDIO_WP_USER: 'admin',
			STUDIO_WP_DISPLAY_NAME: token.displayName,
		} );
		if ( hasPhp ) {
			const output = spawnSync(
				'php',
				[
					'-r',
					`
function get_user_by( $field, $login ) {
	return (object) array( 'ID' => 42, 'user_login' => $login, 'display_name' => getenv( 'INITIAL_NAME' ) );
}
function wp_slash( $name ) { return addslashes( $name ); }
function wp_update_user( $data ) { $data['display_name'] = stripslashes( $data['display_name'] ); echo json_encode( $data ); }
${ php }
`,
				],
				{ env: { ...process.env, ...options?.env, INITIAL_NAME: initialName }, encoding: 'utf8' }
			);
			expect( output.status, output.stderr ).toBe( 0 );
			expect( output.stdout ? JSON.parse( output.stdout ) : null ).toEqual(
				expectedName === initialName ? null : { ID: 42, display_name: expectedName }
			);
		}
	} else {
		expect(
			wp.mock.calls.every( ( [ , , options ] ) => ! options?.env?.STUDIO_WP_DISPLAY_NAME )
		).toBe( true );
	}
} );

it.each( [
	[ '{"error":"Not allowed."}', 'Not allowed.' ],
	[ '', 'The site didn’t answer.' ],
] )( 'says why the site did not run an ability', async ( stdout, reason ) => {
	vi.mocked( runWpCliCommand ).mockResolvedValue( {
		response: { exitCode: Promise.resolve( 0 ), stdoutText: Promise.resolve( stdout ) },
		[ Symbol.dispose ]: () => {},
	} as unknown as Awaited< ReturnType< typeof runWpCliCommand > > );
	await expect(
		runLocalSiteAbility( { path: '/site' } as ConfigSite, { ability: 'events/add', input: {} } )
	).rejects.toThrow( reason );
} );

it( 'gives what an approved change made, or the site’s reason it was not', async () => {
	const answer = ( stdout: string ) =>
		vi.mocked( runWpCliCommand ).mockResolvedValueOnce( {
			response: { exitCode: Promise.resolve( 0 ), stdoutText: Promise.resolve( stdout ) },
			[ Symbol.dispose ]: () => {},
		} as unknown as Awaited< ReturnType< typeof runWpCliCommand > > );
	const site = { path: '/site' } as ConfigSite;

	answer( '{"resolved":true,"result":{"post_id":5}}' );
	expect( await resolveSiteBotApproval( site, 'act_1', 'accept' ) ).toEqual( { post_id: 5 } );

	answer( '{"error":"This action was already resolved."}' );
	await expect( resolveSiteBotApproval( site, 'act_1', 'reject' ) ).rejects.toThrow(
		/^This action was already resolved\.$/
	);
} );
