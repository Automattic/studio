import {
	ackSiteRuntimeTurn,
	claimSiteRuntimeTurn,
	writeSiteRuntimeReply,
	type RuntimeTurn,
} from '@studio/providers/wpcom/browser';
import { __, sprintf } from '@wordpress/i18n';

export interface SiteRuntimeAuth {
	token: string;
	blogId: number;
}

export interface SiteRuntimeOptions {
	runtimeId: string;
	// Read before every claim; null ends the loop (signed out, another account, or opted out).
	getAuth: () => Promise< SiteRuntimeAuth | null >;
	// Runs one turn of the Studio agent and resolves to its reply.
	runTurn: ( turn: RuntimeTurn, signal: AbortSignal ) => Promise< string >;
	signal: AbortSignal;
	sleep?: ( ms: number, signal: AbortSignal ) => Promise< void >;
	onError?: ( error: unknown ) => void;
}

const CLAIM_WAIT_SECONDS = 25;
// A site that answers an empty queue at once, without long-polling, isn't polled faster than this.
export const IDLE_DELAY_MS = 5_000;
const MIN_LONG_POLL_MS = 1_000;
const MAX_BACKOFF_MS = 5 * 60_000;

const backoffDelay = ( failures: number ) =>
	Math.min( MAX_BACKOFF_MS, IDLE_DELAY_MS * 2 ** Math.max( 0, failures - 1 ) );

function abortableSleep( ms: number, signal: AbortSignal ) {
	return new Promise< void >( ( resolve ) => {
		if ( signal.aborted ) return resolve();
		const timer = setTimeout( done, ms );
		function done() {
			clearTimeout( timer );
			signal.removeEventListener( 'abort', done );
			resolve();
		}
		signal.addEventListener( 'abort', done, { once: true } );
	} );
}

// The site registers the runtime as `user-<id>-…`, naming the user who owns it.
const ownerOf = ( runtimeId: string ) => /^user-(\d+)-/.exec( runtimeId )?.[ 1 ];

type RuntimeReply = { content: string; status: 'completed' | 'failed' };

async function agentReply(
	turn: RuntimeTurn,
	runTurn: SiteRuntimeOptions[ 'runTurn' ],
	signal: AbortSignal
): Promise< RuntimeReply > {
	try {
		const content = ( await runTurn( turn, signal ) ).trim();
		return content
			? { content, status: 'completed' }
			: { content: __( 'Studio had no reply to this message.' ), status: 'failed' };
	} catch ( error ) {
		return {
			content: sprintf(
				/* translators: %s: the reason the Studio agent couldn't answer */
				__( 'Studio couldn’t answer: %s' ),
				error instanceof Error ? error.message : String( error )
			),
			status: 'failed',
		};
	}
}

// Answers a claimed turn, even when the agent fails, so the site never waits on the run.
// The claim is acknowledged only once the reply is written; otherwise its lease expires and
// the site offers the turn again.
async function answerRuntimeTurn(
	auth: SiteRuntimeAuth,
	runtimeId: string,
	turn: RuntimeTurn,
	runTurn: SiteRuntimeOptions[ 'runTurn' ],
	signal: AbortSignal
) {
	// The agent runs with the owner's local tools, so it only acts on the owner's own messages.
	const fromOwner = !! turn.actorUserId && turn.actorUserId === ownerOf( runtimeId );
	const reply: RuntimeReply = fromOwner
		? await agentReply( turn, runTurn, signal )
		: {
				content: __( 'Studio answers only the person who added it to this conversation.' ),
				status: 'failed',
		  };
	await writeSiteRuntimeReply( auth, turn, reply );
	await ackSiteRuntimeTurn( auth, turn );
}

export async function runSiteRuntime( options: SiteRuntimeOptions ): Promise< void > {
	const { runtimeId, getAuth, runTurn, signal, onError } = options;
	const sleep = options.sleep ?? abortableSleep;
	let failures = 0;
	while ( ! signal.aborted ) {
		const auth = await getAuth().catch( () => null );
		if ( ! auth || signal.aborted ) return;
		try {
			const started = Date.now();
			const turn = await claimSiteRuntimeTurn( auth, runtimeId, CLAIM_WAIT_SECONDS, signal );
			failures = 0;
			if ( turn ) {
				await answerRuntimeTurn( auth, runtimeId, turn, runTurn, signal );
			} else if ( Date.now() - started < MIN_LONG_POLL_MS ) {
				await sleep( IDLE_DELAY_MS, signal );
			}
		} catch ( error ) {
			if ( signal.aborted ) return;
			failures++;
			onError?.( error );
			await sleep( backoffDelay( failures ), signal );
		}
	}
}
