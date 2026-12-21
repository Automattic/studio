import {
	ackSiteRuntimeTurn,
	claimSiteRuntimeTurn,
	writeSiteRuntimeReply,
	type RuntimeTurn,
} from '@studio/providers/wpcom/browser';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IDLE_DELAY_MS, runSiteRuntime } from '../runtime-loop';

vi.mock( '@studio/providers/wpcom/browser', () => ( {
	claimSiteRuntimeTurn: vi.fn(),
	writeSiteRuntimeReply: vi.fn(),
	ackSiteRuntimeTurn: vi.fn(),
} ) );

const auth = { token: 'token', blogId: 123 };
const turn: RuntimeTurn = {
	claimId: 7,
	leaseToken: 'lease',
	attempts: 1,
	message: '@studio-me which local sites do I have?',
	conversationId: 'session-1',
	runId: 'run-1',
	claimToken: 'claim-token',
	actorUserId: '1',
	history: [ { role: 'user', content: 'Hi' } ],
};

// Runs the loop over these claim results, then stops it.
function start( results: Array< RuntimeTurn | null | Error > ) {
	const controller = new AbortController();
	const sleep = vi.fn( async ( _ms: number, _signal: AbortSignal ) => undefined );
	const runTurn = vi.fn( async () => 'Two sites.' );
	let claims = 0;
	vi.mocked( claimSiteRuntimeTurn ).mockImplementation( async () => {
		const result = results[ claims++ ];
		if ( claims >= results.length ) controller.abort();
		if ( result instanceof Error ) throw result;
		return result;
	} );
	const done = runSiteRuntime( {
		runtimeId: 'user-1-studio-me',
		getAuth: async () => auth,
		runTurn,
		signal: controller.signal,
		sleep,
	} );
	return { done, sleep, runTurn };
}

describe( 'runSiteRuntime', () => {
	beforeEach( () => vi.resetAllMocks() );

	it( 'answers a claimed turn with the agent, then writes the reply and acknowledges it', async () => {
		const runTurn = vi.fn( async () => 'Two sites.' );
		const controller = new AbortController();
		vi.mocked( claimSiteRuntimeTurn ).mockResolvedValueOnce( turn );
		vi.mocked( ackSiteRuntimeTurn ).mockImplementation( async () => controller.abort() );

		await runSiteRuntime( {
			runtimeId: 'user-1-studio-me',
			getAuth: async () => auth,
			runTurn,
			signal: controller.signal,
		} );

		expect( claimSiteRuntimeTurn ).toHaveBeenCalledWith(
			auth,
			'user-1-studio-me',
			25,
			controller.signal
		);
		expect( runTurn ).toHaveBeenCalledWith( turn, controller.signal );
		expect( writeSiteRuntimeReply ).toHaveBeenCalledWith( auth, turn, {
			content: 'Two sites.',
			status: 'completed',
		} );
		expect( ackSiteRuntimeTurn ).toHaveBeenCalledWith( auth, turn );
		expect( vi.mocked( writeSiteRuntimeReply ).mock.invocationCallOrder[ 0 ] ).toBeLessThan(
			vi.mocked( ackSiteRuntimeTurn ).mock.invocationCallOrder[ 0 ]
		);
	} );

	it( 'writes a failed reply when the agent fails', async () => {
		const controller = new AbortController();
		vi.mocked( claimSiteRuntimeTurn ).mockResolvedValueOnce( turn );
		vi.mocked( ackSiteRuntimeTurn ).mockImplementation( async () => controller.abort() );

		await runSiteRuntime( {
			runtimeId: 'user-1-studio-me',
			getAuth: async () => auth,
			runTurn: async () => {
				throw new Error( 'No model.' );
			},
			signal: controller.signal,
		} );

		expect( writeSiteRuntimeReply ).toHaveBeenCalledWith( auth, turn, {
			content: expect.stringContaining( 'No model.' ),
			status: 'failed',
		} );
		expect( ackSiteRuntimeTurn ).toHaveBeenCalled();
	} );

	it( 'declines turns from anyone but the owner without running the agent', async () => {
		const runTurn = vi.fn();
		const controller = new AbortController();
		const other = { ...turn, actorUserId: '2' };
		vi.mocked( claimSiteRuntimeTurn ).mockResolvedValueOnce( other );
		vi.mocked( ackSiteRuntimeTurn ).mockImplementation( async () => controller.abort() );

		await runSiteRuntime( {
			runtimeId: 'user-1-studio-me',
			getAuth: async () => auth,
			runTurn,
			signal: controller.signal,
		} );

		expect( runTurn ).not.toHaveBeenCalled();
		expect( writeSiteRuntimeReply ).toHaveBeenCalledWith( auth, other, {
			content: expect.stringContaining( 'only the person' ),
			status: 'failed',
		} );
		expect( ackSiteRuntimeTurn ).toHaveBeenCalledWith( auth, other );
	} );

	it( 'waits on an empty queue, backs off further after each error and resets on success', async () => {
		const { done, sleep, runTurn } = start( [
			null,
			new Error( 'HTTP 502' ),
			new Error( 'HTTP 502' ),
			null,
		] );
		await done;

		expect( claimSiteRuntimeTurn ).toHaveBeenCalledTimes( 4 );
		expect( runTurn ).not.toHaveBeenCalled();
		expect( writeSiteRuntimeReply ).not.toHaveBeenCalled();
		expect( sleep.mock.calls.map( ( [ ms ] ) => ms ) ).toEqual( [
			IDLE_DELAY_MS,
			IDLE_DELAY_MS,
			IDLE_DELAY_MS * 2,
			IDLE_DELAY_MS,
		] );
	} );

	it( 'stops when the user signs out or opts out', async () => {
		await runSiteRuntime( {
			runtimeId: 'user-1-studio-me',
			getAuth: async () => null,
			runTurn: vi.fn(),
			signal: new AbortController().signal,
		} );
		expect( claimSiteRuntimeTurn ).not.toHaveBeenCalled();
	} );
} );
