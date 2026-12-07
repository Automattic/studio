import { STOPPED_WITHOUT_ANSWER } from '@studio/agent/protocol/tools';
import { __ } from '@wordpress/i18n';
import { Type } from 'typebox';
import { defineTool, READ_ONLY, type StudioToolDefinition } from './define-tool';
import { textResult } from './utils';

const WHEN_TO_ASK =
	'Call it right before you delete or overwrite anything the user did not name themselves, whatever it is and wherever it lives. ' +
	'What matters is who chose the target: when the request is open-ended ("clean up", "free up space", "start over") or you picked what goes, ask, and list on the card exactly what will go. ' +
	'Always call it before site_push or site_pull when the user did not name the remote site, even when the local site has only one, and name that site on the card. ' +
	'Do not call it when the user named the exact thing to delete or replace, for files and content you created in this conversation, for the routine steps of a site build, or once they told you not to ask.';

const WHEN_TO_ASK_IN_AUTO =
	'Auto is on: the user lets you act without confirmation, so deleting, overwriting, pushing and pulling sites and their content run without a card. ' +
	'Call it only before something that could do grave harm beyond a site: exposing or sending passwords, keys or other secrets, ' +
	'or deleting or changing files and settings outside Studio’s sites in a way that could break the user’s computer or accounts.';

// Studio's confirmation card, shown when the agent judges an action needs the
// user's approval. `autoMode` is the user's Auto setting, which narrows that
// judgment to what could do grave harm.
export function createConfirmActionTool( {
	autoMode,
}: {
	autoMode: boolean;
} ): StudioToolDefinition {
	return defineTool(
		'confirm_action',
		'Shows the user a confirmation card for an action and waits for their answer. ' +
			`${ autoMode ? WHEN_TO_ASK_IN_AUTO : WHEN_TO_ASK } ` +
			'One card covers several related actions, such as deleting five sites. ' +
			'Run the action only when the result is "Approved".',
		{
			action: Type.String( {
				description:
					'The action and what it acts on, as a short phrase in the user’s language, such as "Push “My Site” to example.com".',
			} ),
			details: Type.Array( Type.String(), {
				description:
					'Each target in full and each consequence, one per line, in the user’s language: what is deleted, replaced or exposed.',
			} ),
		},
		async ( args, { host } ) => {
			if ( ! host.confirm ) {
				throw new Error( 'Nobody can answer a confirmation card here.' );
			}
			const approve = __( 'Approve' );
			const decline = __( 'Decline' );
			const answer = await host.confirm( {
				question: args.action,
				options: [
					{ label: approve, description: '' },
					{ label: decline, description: '' },
				],
				confirmation: { details: args.details },
			} );
			if ( answer === approve ) {
				return textResult( 'Approved.' );
			}
			const reply =
				answer?.trim() && answer !== decline && answer !== STOPPED_WITHOUT_ANSWER
					? ` The user replied instead: "${ answer.trim() }".`
					: '';
			return textResult(
				`Declined.${ reply } Do not run it, and do not reach the same result another way. Tell the user it was not run, and end your reply by asking them what they want to do instead.`
			);
		},
		{
			annotations: READ_ONLY,
			promptSnippet: 'Ask the user to approve an action on a confirmation card',
		}
	);
}
