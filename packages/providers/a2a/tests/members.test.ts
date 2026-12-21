import { describe, expect, it, vi } from 'vitest';
import { listMembers, restMemberRequest, updateMember } from '../members';

describe( 'conversation member abilities', () => {
	it( 'reads the resolved roster through the session scope', async () => {
		const request = vi.fn( async () => ( {
			status: 200,
			body: {
				members: [
					{ member: 'agent:editor', policy: { respond: 'mention', continue: 'eligible' } },
					{ member: 'agent:reviewer', policy: { respond: 'always', continue: 'judge' } },
					{ member: 'user:123' },
				],
			},
		} ) );
		await expect( listMembers( request, 'shared' ) ).resolves.toEqual( {
			writable: true,
			members: [
				{ member: 'agent:editor', policy: 'mentioned' },
				{ member: 'agent:reviewer', policy: 'judge' },
				{ member: 'user:123', policy: undefined },
			],
		} );
		expect( request ).toHaveBeenCalledWith( 'agents/list-members', {
			scope: { type: 'session', id: 'shared' },
		} );
	} );

	it( 'treats a site that cannot store members as read-only', async () => {
		const request = vi.fn( async () => ( {
			status: 501,
			body: { code: 'agents_member_store_disabled' },
		} ) );
		await expect( updateMember( request, 'shared', 'agent:reviewer', 'mentioned' ) ).resolves.toBe(
			false
		);
		expect( request ).toHaveBeenCalledWith( 'agents/update-member', {
			scope: { type: 'session', id: 'shared' },
			member: 'agent:reviewer',
			operation: 'set',
			policy: { respond: 'mention', start: 'mention', continue: 'eligible' },
		} );
	} );

	it( 'preserves the authenticated REST root on plain permalinks', async () => {
		const fetch = vi
			.spyOn( globalThis, 'fetch' )
			.mockResolvedValue( Response.json( { members: [] } ) );
		try {
			await listMembers(
				restMemberRequest( {
					endpoint: 'https://site.example/wordpress/?rest_route=/agents-api/v1/agent/editor',
					headers: { Authorization: 'Basic test' },
					redirect: 'error',
				} ),
				'shared'
			);
			const [ url, init ] = fetch.mock.calls[ 0 ];
			expect( new URL( String( url ) ).pathname ).toBe( '/wordpress/' );
			expect( new URL( String( url ) ).searchParams.get( 'rest_route' ) ).toBe(
				'/wp-abilities/v1/abilities/agents/list-members/run'
			);
			expect( new URL( String( url ) ).searchParams.get( 'input[scope][id]' ) ).toBe( 'shared' );
			expect( init?.method ).toBe( 'GET' );
			expect( new Headers( init?.headers ).get( 'Authorization' ) ).toBe( 'Basic test' );
		} finally {
			fetch.mockRestore();
		}
	} );
} );
