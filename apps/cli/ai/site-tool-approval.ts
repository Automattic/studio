import { getErrorMessage } from '@studio/common/lib/error-formatting';
import { readHeldChange } from '@studio/providers/site-approvals';
import { __, sprintf } from '@wordpress/i18n';
import type { AskUserHandler } from '@studio/agent/core/types';

/**
 * Some of a site's tools don't make their change: the site holds it until a person approves. Shows
 * that change on Studio's confirmation card, gives the site the answer, and returns what the bot is
 * told. Any other result is returned as it is.
 */
export async function settleHeldChange(
	result: unknown,
	{
		approveForUser,
		askUser,
		resolve,
		signal,
		unattended,
	}: {
		// Set when the user chose not to be asked. Gives nothing when the site wants them asked anyway.
		approveForUser?: ( id: string ) => Promise< { result: unknown } | undefined >;
		askUser: AskUserHandler;
		// What the change gave when it's made. Rejects with the site's reason when the site refuses.
		resolve: ( id: string, decision: 'accept' | 'reject' ) => Promise< unknown >;
		// Aborted when the turn was stopped, so nobody is asked.
		signal?: AbortSignal;
		// Nobody is there to answer: the card is recorded, and declined.
		unattended: boolean;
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
	if ( approveForUser && ! signal?.aborted ) {
		try {
			const approved = await approveForUser( held.id );
			if ( approved ) {
				return { approval: 'The site made the change.', result: approved.result };
			}
		} catch ( error ) {
			return unconfirmed( error );
		}
	}
	const approve = __( 'Approve' );
	/* translators: %s is a change a bot wants to make, such as "Edit the About page". */
	const question = sprintf( __( 'Approve: %s?' ), held.summary.replace( /[.?]$/, '' ) );
	let answer: string | undefined;
	try {
		signal?.throwIfAborted();
		answer = (
			await askUser( [
				{
					question,
					options: [
						{ label: approve, description: '' },
						{ label: __( 'Decline' ), description: '' },
					],
					confirmation: {
						details: held.changes.flatMap( ( { label, before, after } ) =>
							! before
								? [ label ? `${ label }: ${ after }` : after ]
								: [
										/* translators: %s is the text a change replaces. */
										sprintf( __( 'Before: %s' ), before ),
										/* translators: %s is the text a change puts there. */
										sprintf( __( 'After: %s' ), after ),
								  ]
						),
					},
				},
			] )
		)[ question ];
	} catch ( error ) {
		// Stopped before an answer. Left waiting, the site could still make the change later.
		await resolve( held.id, 'reject' ).catch( () => undefined );
		throw error;
	}
	if ( ! unattended && answer === approve ) {
		try {
			const result = await resolve( held.id, 'accept' );
			return { approval: 'Approved. The site made the change.', result };
		} catch ( error ) {
			return `The user approved. ${ unconfirmed( error ) }`;
		}
	}
	const refusal = unattended
		? 'Not approved: nobody is watching this run, so nobody could approve it.'
		: `Not approved. The user answered: "${ answer ?? '' }".`;
	try {
		await resolve( held.id, 'reject' );
	} catch ( error ) {
		return `${ refusal } ${ unconfirmed( error ) }`;
	}
	return `${ refusal } Nothing changed. Do not reach the same result another way. ${
		unattended ? 'Say so in your reply.' : 'Ask the user what they want instead.'
	}`;
}
