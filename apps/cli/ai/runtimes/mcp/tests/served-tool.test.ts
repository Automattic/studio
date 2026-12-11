// @vitest-environment node
import { AfterChecks, type AnyStudioAgentTool } from '@studio/agent/node';
import { expect, it, vi } from 'vitest';
import { runServedTool } from 'cli/ai/runtimes/mcp/served-tool';
import { createFakeHost, fakeSite } from '../../../../../../packages/agent/node/tests/fake-host';
import { createWordPressSite } from '../../../../../../packages/agent/node/tests/wordpress-site';

it( 'returns notes for changes even if the tool fails after making them', async () => {
	const site = createWordPressSite();
	try {
		const host = createFakeHost();
		vi.mocked( host.sites.resolve ).mockResolvedValue( { ...fakeSite, path: site.root } );
		const tool = {
			name: 'wp_cli',
			async rawHandler() {
				site.setPostStatus( 5, 'draft' );
				throw new Error( 'WP-CLI failed' );
			},
		} as unknown as AnyStudioAgentTool;
		const result = await runServedTool(
			tool,
			{ nameOrPath: site.root },
			{},
			new AfterChecks( host )
		);
		expect( result ).toMatchObject( {
			isError: true,
			content: [
				{
					type: 'text',
					text: expect.stringMatching(
						/^WP-CLI failed\n<studio-notes>\n- .*links "Contact" to page 5 "Contact", which is a draft/
					),
				},
			],
		} );
	} finally {
		site.remove();
	}
} );
