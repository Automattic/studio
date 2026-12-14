import { describe, expect, it, vi } from 'vitest';
import { bindTool } from '@studio/agent/node/tools/define-tool';
import { domainChangeTool, domainLookupTool } from '@studio/agent/node/tools/domains';
import { pushSiteTool } from '@studio/agent/node/tools/push-site';
import { createFakeHost, fakeRemoteSite } from './fake-host';

describe( 'domain tools', () => {
	it( 'reads through the host and says what an action is missing', async () => {
		const host = createFakeHost();
		const lookup = bindTool( domainLookupTool, host );

		await lookup.rawHandler( { action: 'search', query: 'family farm', tlds: [ 'blog' ] } );
		expect( host.domains.search ).toHaveBeenCalledWith( 'family farm', {
			count: undefined,
			tlds: [ 'blog' ],
			remoteSite: undefined,
		} );

		await expect( lookup.rawHandler( { action: 'dns' } ) ).rejects.toThrow( 'dns needs `domain`.' );
	} );

	it( 'changes DNS records in one update, and switches nameservers back to WordPress.com', async () => {
		const host = createFakeHost();
		const change = bindTool( domainChangeTool, host );
		const remove = [ { type: 'A' as const, name: '@' } ];
		const add = [ { type: 'A' as const, name: '@', value: '192.0.2.10' } ];

		await change.rawHandler( { action: 'update_dns', domain: 'farm.com', remove, add } );
		expect( host.domains.updateDns ).toHaveBeenCalledWith( 'farm.com', { add, remove } );

		await change.rawHandler( {
			action: 'set_nameservers',
			domain: 'farm.com',
			useWordPressComNameservers: true,
		} );
		expect( host.domains.nameservers ).toHaveBeenCalledWith( 'farm.com', 'wpcom' );

		await expect(
			change.rawHandler( { action: 'set_primary', domain: 'farm.com' } )
		).rejects.toThrow( 'set_primary needs `remoteSite`.' );
	} );

	it( 'suggests a domain after a push to a production site still on its free address', async () => {
		const host = createFakeHost();
		const push = bindTool( pushSiteTool, host );
		const pushed = async () => {
			const result = await push.rawHandler( { nameOrPath: 'site', remoteSite: '111' } );
			return result.content[ 0 ].type === 'text' ? result.content[ 0 ].text : '';
		};
		const address = { domain: 'myprod.wordpress.com', kind: 'address' as const };

		vi.mocked( host.domains.list ).mockResolvedValue( [ address ] );
		expect( await pushed() ).toContain( 'no domain of its own yet' );
		expect( host.domains.list ).toHaveBeenCalledWith( fakeRemoteSite.url );

		vi.mocked( host.domains.list ).mockResolvedValue( [
			address,
			{ domain: 'myprod.com', kind: 'registration' },
		] );
		expect( await pushed() ).not.toContain( 'domain of its own' );

		vi.mocked( host.domains.list ).mockResolvedValue( [ address ] );
		vi.mocked( host.sync.push ).mockResolvedValue( { ...fakeRemoteSite, isStaging: true } );
		expect( await pushed() ).not.toContain( 'domain of its own' );
	} );
} );
