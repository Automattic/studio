import { expect, it, vi } from 'vitest';
import { bindTool } from '@studio/agent/core/tools/define-tool';
import { pushSiteTool } from '@studio/agent/node/tools/push-site';
import { createFakeHost, fakeRemoteSite } from './fake-host';

it( 'tells the agent what a push changed on the live site', async () => {
	const host = createFakeHost();
	vi.mocked( host.sync.push ).mockResolvedValue( {
		...fakeRemoteSite,
		changes: {
			options: [],
			plugins: { activated: [], deactivated: [] },
			content: [ { type: 'page', added: 0, updated: 0, removed: 4 } ],
		},
	} );
	const result = await bindTool( pushSiteTool, host ).rawHandler( {
		nameOrPath: 'site',
		remoteSite: '111',
	} );
	expect( result.content[ 0 ] ).toMatchObject( {
		text: expect.stringContaining( '- Pages: 4 removed.' ),
	} );
} );
