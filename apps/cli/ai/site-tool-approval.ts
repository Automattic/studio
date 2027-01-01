import { getErrorMessage } from '@studio/common/lib/error-formatting';
import { readHeldChange } from '@studio/providers/site-approvals';
import { __, sprintf } from '@wordpress/i18n';
import type { AskUserHandler } from '@studio/agent/core/types';

interface Asking {
	askUser: AskUserHandler;
	// Aborted when the turn was stopped, so nobody is asked.
	signal?: AbortSignal;
	// Nobody is there to answer: the card is recorded, and declined.
	unattended: boolean;
}

const NOTHING_CHANGED = 'Nothing changed. Do not reach the same result another way.';

// Shows a change on Studio's confirmation card. Resolves with nothing once it's approved, and
// otherwise with what the bot is told. Rejects when the turn is stopped before an answer.
async function askForApproval(
	{ summary, details }: { summary: string; details: string[] },
	{ askUser, signal, unattended }: Asking
): Promise< { refusal: string; advice: string } | undefined > {
	const approve = __( 'Approve' );
	/* translators: %s is a change a bot wants to make, such as "Edit the About page". */
	const question = sprintf( __( 'Approve: %s?' ), summary.replace( /[.?]$/, '' ) );
	signal?.throwIfAborted();
	const answer = (
		await askUser( [
			{
				question,
				options: [
					{ label: approve, description: '' },
					{ label: __( 'Decline' ), description: '' },
				],
				confirmation: { details },
			},
		] )
	)[ question ];
	if ( unattended ) {
		return {
			refusal: 'Not approved: nobody is watching this run, so nobody could approve it.',
			advice: 'Say so in your reply.',
		};
	}
	return answer === approve
		? undefined
		: {
				refusal: `Not approved. The user answered: "${ answer ?? '' }".`,
				advice: 'Ask the user what they want instead.',
		  };
}

const describeValue = ( value: unknown ) =>
	typeof value === 'string' ? value : JSON.stringify( value );

/**
 * Runs a tool of a site's plugin that can change something, once the user approves it on Studio's
 * confirmation card.
 */
export async function runOnceApproved(
	{ summary, site, input }: { summary: string; site: string; input: unknown },
	run: () => Promise< unknown >,
	asking: Asking
): Promise< unknown > {
	const fields =
		typeof input === 'object' && input !== null && ! Array.isArray( input )
			? Object.entries( input ).map(
					( [ name, value ] ) => `${ name }: ${ describeValue( value ) }`
			  )
			: input === undefined
			? []
			: [ describeValue( input ) ];
	const refused = await askForApproval(
		{
			summary,
			/* translators: %s: a site's name. */
			details: [ sprintf( __( 'On %s' ), site ), ...fields ],
		},
		asking
	);
	return refused ? `${ refused.refusal } ${ NOTHING_CHANGED } ${ refused.advice }` : run();
}

/**
 * Some of a site's tools don't make their change: the site holds it until a person approves. Shows
 * that change on Studio's confirmation card, gives the site the answer, and returns what the bot is
 * told. Any other result is returned as it is.
 */
export async function settleHeldChange(
	result: unknown,
	{
		approveForUser,
		resolve,
		...asking
	}: Asking & {
		// Set when the user chose not to be asked. Gives nothing when the site wants them asked anyway.
		approveForUser?: ( id: string ) => Promise< { result: unknown } | undefined >;
		// What the change gave when it's made. Rejects with the site's reason when the site refuses.
		resolve: ( id: string, decision: 'accept' | 'reject' ) => Promise< unknown >;
	}
): Promise< unknown > {
	const held = readHeldChange( result );
	if ( ! held ) {
		return result;
	}
	const unconfirmed = ( error: unknown ) =>
		`The site didn’t confirm it: “${ getErrorMessage(
			error
		) }”. The change may have been made, or may still be waiting for approval on the site. Do not propose it again. Check what the site has now, and tell the user.`;
	if ( approveForUser && ! asking.signal?.aborted ) {
		try {
			const approved = await approveForUser( held.id );
			if ( approved ) {
				return { approval: 'The site made the change.', result: approved.result };
			}
		} catch ( error ) {
			return unconfirmed( error );
		}
	}
	const details = held.changes.flatMap( ( { label, before, after } ) =>
		! before
			? [ label ? `${ label }: ${ after }` : after ]
			: [
					/* translators: %s is the text a change replaces. */
					sprintf( __( 'Before: %s' ), before ),
					/* translators: %s is the text a change puts there. */
					sprintf( __( 'After: %s' ), after ),
			  ]
	);
	let refused: Awaited< ReturnType< typeof askForApproval > >;
	try {
		refused = await askForApproval( { summary: held.summary, details }, asking );
	} catch ( error ) {
		// Stopped before an answer. Left waiting, the site could still make the change later.
		await resolve( held.id, 'reject' ).catch( () => undefined );
		throw error;
	}
	if ( ! refused ) {
		try {
			const result = await resolve( held.id, 'accept' );
			return { approval: 'Approved. The site made the change.', result };
		} catch ( error ) {
			return `The user approved. ${ unconfirmed( error ) }`;
		}
	}
	try {
		await resolve( held.id, 'reject' );
	} catch ( error ) {
		return `${ refused.refusal } ${ unconfirmed( error ) }`;
	}
	return `${ refused.refusal } ${ NOTHING_CHANGED } ${ refused.advice }`;
}
