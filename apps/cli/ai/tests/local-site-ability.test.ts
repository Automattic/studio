import { expect, it, vi } from 'vitest';
import { runLocalSiteAbility } from 'cli/ai/local-site-agent';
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
