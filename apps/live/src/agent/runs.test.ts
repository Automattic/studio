import { describe, expect, it, vi } from 'vitest';
import { LiveChats } from '../chats';
import { LiveAgentRuns } from './runs';

describe( 'Starting a browser turn', () => {
	it( 'rejects the send when the chat lease fails and lets the caller try again', async () => {
		const chats = new LiveChats( () => {} );
		const lease = vi
			.spyOn( chats, 'takeLease' )
			.mockRejectedValueOnce( new Error( 'Lease unavailable' ) )
			.mockResolvedValue( undefined );
		const release = vi.spyOn( chats, 'releaseLease' ).mockResolvedValue( undefined );
		vi.spyOn( chats, 'read' ).mockResolvedValue( undefined );
		const append = vi.spyOn( chats, 'appendCustom' );
		const emit = vi.fn();
		const runs = new LiveAgentRuns( chats, { name: 'wp-cli', url: '/wp-cli' }, emit );
		runs.setSignIn( {
			token: 'test',
			user: { id: 7, email: 'user@example.test', displayName: 'Test' },
			expiresAt: Date.now() + 60000,
		} );
		await expect( runs.continueSession( 'one', 'Build' ) ).rejects.toThrow( 'Lease unavailable' );
		expect( await runs.getActiveRuns() ).toEqual( [] );
		expect( release ).not.toHaveBeenCalled();
		await expect( runs.continueSession( 'one', 'Build' ) ).rejects.toThrow(
			'Session one not found'
		);
		expect( lease ).toHaveBeenCalledTimes( 2 );
		expect( release ).toHaveBeenCalledWith( 'one' );
		expect( append ).not.toHaveBeenCalled();
		expect( emit ).not.toHaveBeenCalled();
	} );
} );
