import { readHeldChange } from '@studio/providers/site-approvals';
import { __, sprintf } from '@wordpress/i18n';
import type { AskUserHandler } from '@studio/agent/core/types';

/**
 * Some of a site's tools and abilities don't make their change: the site holds it until a person approves. Shows
 * that change on Studio's confirmation card, gives the site the answer, and returns what the bot is
 * told. Any other result is returned as it is.
 */
export async function settleHeldChange(
	result: unknown,
	{
		askUser,
		resolve,
		unattended,
	}: {
		askUser: AskUserHandler;
		resolve: ( id: string, decision: 'accepted' | 'rejected' ) => Promise< void >;
		// Nobody is there to answer: the card is recorded, and declined.
		unattended: boolean;
	}
): Promise< unknown > {
	const held = readHeldChange( result );
	if ( ! held ) {
		return result;
	}
	// The site keeps a change it couldn't be told about waiting, and doesn't make it.
	const decline = () => resolve( held.id, 'rejected' ).catch( () => undefined );
	const approve = __( 'Approve' );
	/* translators: %s is a change a bot wants to make, such as "Edit the About page". */
	const question = sprintf( __( 'Approve: %s?' ), held.summary.replace( /[.?]$/, '' ) );
	let answer: string | undefined;
	try {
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
							before === undefined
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
		await decline();
		throw error;
	}
	if ( ! unattended && answer === approve ) {
		await resolve( held.id, 'accepted' );
		return 'Approved. The site made the change.';
	}
	await decline();
	return unattended
		? 'Not approved: nobody is watching this run, so nobody could approve it. Nothing changed. Do not reach the same result another way. Say so in your reply.'
		: `Not approved. The user answered: "${
				answer ?? ''
		  }". Nothing changed. Do not reach the same result another way. Ask the user what they want instead.`;
}
