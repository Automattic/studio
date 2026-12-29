import { expect, it, vi } from 'vitest';
import { resolveSiteBotApproval, runLocalSiteAbility } from 'cli/ai/local-site-agent';
import { runWpCliCommand } from 'cli/lib/run-wp-cli-command';
import type { ConfigSite } from '@studio/common/lib/config/schema';

vi.mock( 'cli/lib/run-wp-cli-command', () => ( { runWpCliCommand: vi.fn() } ) );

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
	const answer = ( code: number, stdout: string, stderr: string ) =>
		vi.mocked( runWpCliCommand ).mockResolvedValueOnce( {
			response: {
				exitCode: Promise.resolve( code ),
				stdoutText: Promise.resolve( stdout ),
				stderrText: Promise.resolve( stderr ),
			},
			[ Symbol.dispose ]: () => {},
		} as unknown as Awaited< ReturnType< typeof runWpCliCommand > > );
	const site = { path: '/site' } as ConfigSite;

	answer( 0, 'Success: Pending action accepted.\n{"result":{"post_id":5}}\n', '' );
	expect( await resolveSiteBotApproval( site, 'act_1', 'accept' ) ).toEqual( { post_id: 5 } );

	answer( 1, '', 'PHP Warning: Old code.\nError: This action was already resolved.\n' );
	await expect( resolveSiteBotApproval( site, 'act_1', 'reject' ) ).rejects.toThrow(
		/^This action was already resolved\.$/
	);
} );
