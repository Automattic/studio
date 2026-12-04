import { STOPPED_WITHOUT_ANSWER } from '@studio/agent/protocol/tools';
import { readAgentAutoMode } from '@studio/common/lib/user-settings/user-preferences';
import { __ } from '@wordpress/i18n';
import { textResult } from './utils';
import type { StudioAgentHost } from '@studio/agent/node/host';

// Studio's confirmation card for a destructive action, in the user's language.
export interface ConfirmationCard {
	// The action and what it acts on. Answers travel keyed by it, so calls that
	// do different things need different headings.
	heading: string;
	// Each target in full, and each consequence, exactly as the call will run.
	details: string[];
}

/**
 * Asks the user to approve a destructive action on its card, right before the
 * tool changes anything. Returns nothing when the action may run: the user
 * approved it, Auto is on and the action doesn't ask in Auto, or the host shows
 * no cards. Otherwise returns the tool result that refuses it. `describe` writes
 * the card, only when the user is asked.
 */
export async function confirmAction(
	host: StudioAgentHost,
	describe: () => ConfirmationCard | Promise< ConfirmationCard >,
	{ askInAuto = false }: { askInAuto?: boolean } = {}
): Promise< ReturnType< typeof textResult > | undefined > {
	if ( ! host.confirm || ( ! askInAuto && ( await readAgentAutoMode() ) ) ) {
		return undefined;
	}
	const card = await describe();
	const approve = __( 'Approve' );
	const decline = __( 'Decline' );
	const answer = await host.confirm( {
		question: card.heading,
		options: [
			{ label: approve, description: '' },
			{ label: decline, description: '' },
		],
		confirmation: { details: card.details },
	} );
	if ( answer === approve ) {
		return undefined;
	}
	const reply =
		answer?.trim() && answer !== decline && answer !== STOPPED_WITHOUT_ANSWER
			? ` The user replied instead: "${ answer.trim() }".`
			: '';
	return textResult(
		`Not run: the user did not approve "${ card.heading }".${ reply } Do not try it again in this turn, and do not reach the same result another way. Tell the user it was not run, and end your reply by asking them what they want to do instead.`
	);
}
