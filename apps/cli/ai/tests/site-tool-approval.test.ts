import { describe, expect, it, vi } from 'vitest';
import { runOnceApproved, settleHeldChange } from 'cli/ai/site-tool-approval';
import type { AskUserQuestion } from '@studio/agent/core/types';

const HELD = {
	type: 'approval_required',
	payload: {
		action_id: 'act_1',
		summary: 'Edit “About”',
		preview: { originalContent: 'Open 9–5', replacementContent: 'Open 9–6' },
		apply_input: { post_id: 5 },
	},
};

describe( 'runOnceApproved', () => {
	it.each( [
		[ 'Approve', false, 1, /refunded/ ],
		[ 'Decline', false, 0, /Not approved.*Nothing changed/ ],
		[ 'Approve', true, 0, /nobody is watching/ ],
	] )(
		'runs a plugin’s tool only when the user approves: %s (unattended: %s)',
		async ( answer, unattended, runs, told ) => {
			const askUser = vi.fn( async ( [ { question } ]: AskUserQuestion[] ) => ( {
				[ question ]: answer,
			} ) );
			const run = vi.fn( async () => 'refunded' );
			const input = { order: 12, items: [ 'bread' ], reason: 'Late' };
			const change = { summary: 'Refund order', site: 'Bakery', input };
			expect( await runOnceApproved( change, run, { askUser, unattended } ) ).toMatch( told );
			expect( run ).toHaveBeenCalledTimes( runs );
			expect( askUser.mock.calls[ 0 ][ 0 ][ 0 ] ).toMatchObject( {
				question: 'Approve: Refund order?',
				confirmation: {
					details: [ 'On Bakery', 'order: 12', 'items: ["bread"]', 'reason: Late' ],
				},
			} );
		}
	);
} );

describe( 'settleHeldChange', () => {
	it.each( [
		[ 'Approve', false, 'accept', /Approved.*about-us/ ],
		[ 'Decline', false, 'reject', /Not approved.*Nothing changed/ ],
		[ 'Make it 7 instead', false, 'reject', /Make it 7 instead/ ],
		[ 'Approve', true, 'reject', /nobody is watching/ ],
	] )(
		'gives the site the answer %s (unattended: %s)',
		async ( answer, unattended, decision, told ) => {
			const askUser = vi.fn( async ( [ { question } ]: AskUserQuestion[] ) => ( {
				[ question ]: answer,
			} ) );
			const resolve = vi.fn( async () => ( { post_url: 'http://localhost/about-us' } ) );
			expect(
				JSON.stringify( await settleHeldChange( HELD, { askUser, resolve, unattended } ) )
			).toMatch( told );
			expect( askUser.mock.calls[ 0 ][ 0 ][ 0 ] ).toMatchObject( {
				question: 'Approve: Edit “About”?',
				confirmation: { details: [ 'Before: Open 9–5', 'After: Open 9–6' ] },
			} );
			expect( resolve ).toHaveBeenCalledExactlyOnceWith( 'act_1', decision );
		}
	);

	it.each( [
		[ 'Approve', false ],
		[ 'Decline', false ],
		[ 'Approve', true ],
	] )(
		'passes on why the site refused the answer %s (unattended: %s)',
		async ( answer, unattended ) => {
			const told = await settleHeldChange( HELD, {
				askUser: async ( [ { question } ] ) => ( { [ question ]: answer } ),
				resolve: vi.fn().mockRejectedValue( new Error( 'Already resolved.' ) ),
				unattended,
			} );
			expect( told ).toMatch( /Already resolved\..*may have been made, or may still be waiting/ );
			expect( told ).not.toContain( 'Nothing changed' );
		}
	);

	it.each( [
		[ 'makes the change', async () => ( { result: 'about-us' } ), 0, /made the change.*about-us/ ],
		[ 'asks when the site wants that', async () => undefined, 1, /Approved/ ],
		[
			'passes on why it failed',
			() => Promise.reject( new Error( 'Disk full.' ) ),
			0,
			/Disk full\./,
		],
	] )( 'for a user who chose not to be asked, %s', async ( _, approveForUser, asked, told ) => {
		const askUser = vi.fn( async ( [ { question } ]: AskUserQuestion[] ) => ( {
			[ question ]: 'Approve',
		} ) );
		const resolve = vi.fn( async () => undefined );
		const result = await settleHeldChange( HELD, {
			approveForUser,
			askUser,
			resolve,
			unattended: false,
		} );
		expect( JSON.stringify( result ) ).toMatch( told );
		expect( askUser ).toHaveBeenCalledTimes( asked );
		expect( resolve ).toHaveBeenCalledTimes( asked );
	} );

	it( 'asks nobody and declines when the turn was stopped while the site saved the change', async () => {
		const askUser = vi.fn();
		const resolve = vi.fn( async () => undefined );
		const signal = AbortSignal.abort();
		await expect(
			settleHeldChange( HELD, { askUser, resolve, signal, unattended: false } )
		).rejects.toThrow();
		expect( askUser ).not.toHaveBeenCalled();
		expect( resolve ).toHaveBeenCalledExactlyOnceWith( 'act_1', 'reject' );
	} );

	it( 'declines when the chat is stopped, and leaves other results alone', async () => {
		const resolve = vi.fn( async () => undefined );
		const askUser = vi.fn().mockRejectedValue( new Error( 'Stopped' ) );
		const options = { askUser, resolve, unattended: false };
		await expect( settleHeldChange( HELD, options ) ).rejects.toThrow( 'Stopped' );
		expect( resolve ).toHaveBeenCalledExactlyOnceWith( 'act_1', 'reject' );

		const result = { title: 'Opening night' };
		expect( await settleHeldChange( result, options ) ).toBe( result );
		expect( askUser ).toHaveBeenCalledOnce();
	} );
} );
