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
