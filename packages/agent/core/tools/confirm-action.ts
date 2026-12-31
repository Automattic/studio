import { __ } from '@wordpress/i18n';
import { Type } from 'typebox';
import { defineTool, READ_ONLY, type StudioToolDefinition } from './define-tool';
import { textResult } from './utils';
import type { AskUserHandler } from '@studio/agent/core/types';

const WHEN_TO_ASK =
	'Call it right before you delete or overwrite anything the user did not name themselves, whatever it is and wherever it lives. ' +
	'What matters is who chose the target: when the request is open-ended ("clean up", "free up space", "start over") or you picked what goes, ask, and list on the card exactly what will go. ' +
	'Always call it before site_push or site_pull when the user did not name the remote site, even when the local site has only one, and name that site on the card. ';

const LIVE_CHANGE =
	'On a live site, also call it before the first write of a big change its visitors will see at once, such as a new theme, a redesigned page or template, or edits to many posts, even when the user asked for that change, and list on the card what will change. ';

const PREVIEW_CHANGE =
	'Treat the active unlaunched preview like a local site. Do not ask for routine build steps such as activating a requested theme or redesigning a page. Ask before launching the site or making it public. ';

const WHEN_TO_SKIP =
	'Otherwise, do not call it when the user named the exact thing to delete or replace, for small edits they asked for on a live site, like a text fix or a new page, for files and content you created in this conversation, for the routine steps of a local site build, or once they told you not to ask.';

const WHEN_TO_ASK_IN_AUTO =
	'Auto is on: the user lets you act without confirmation, so deleting, overwriting, pushing and pulling sites and their content run without a card. ' +
	'Call it only before something that could do grave harm beyond a site: exposing or sending passwords, keys or other secrets, ' +
	'or deleting or changing files and settings outside Studio’s sites in a way that could break the user’s computer or accounts.';

const UNATTENDED =
	'Nobody is watching this run, so the card is declined at once: still call it, and leave out what it does not approve.';

// Studio's confirmation card, shown when the agent judges an action needs the
// user's approval. `autoMode` is the user's Auto setting, which narrows that
// judgment to what could do grave harm. In an `unattended` run nobody is there to
// answer: the card is still recorded through `onAskUser`, and it is declined.
export function createConfirmActionTool(
	onAskUser: AskUserHandler,
	{
		autoMode,
		unlaunchedPreview = false,
		unattended = false,
		declinedActions = new Set< string >(),
	}: {
		autoMode: boolean;
		unlaunchedPreview?: boolean;
		unattended?: boolean;
		declinedActions?: Set< string >;
	}
): StudioToolDefinition {
	const whenToAsk =
		WHEN_TO_ASK + ( unlaunchedPreview ? PREVIEW_CHANGE : LIVE_CHANGE ) + WHEN_TO_SKIP;
	return defineTool(
		'confirm_action',
		'Shows the user a confirmation card for an action and waits for their answer. ' +
			`${ autoMode ? WHEN_TO_ASK_IN_AUTO : whenToAsk } ` +
			'One card covers several related actions, such as deleting five sites. ' +
			'Run the action only when the result is "Approved".' +
			( unattended ? ` ${ UNATTENDED }` : '' ),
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
		async ( args ) => {
			const key = JSON.stringify( [ args.action, args.details ] );
			if ( declinedActions.has( key ) ) {
				return {
					...textResult( 'Not approved. The user already declined this action.' ),
					terminate: true,
				};
			}
			const approve = __( 'Approve' );
			const decline = __( 'Decline' );
			const answers = await onAskUser( [
				{
					question: args.action,
					options: [
						{ label: approve, description: '' },
						{ label: decline, description: '' },
					],
					confirmation: { details: args.details },
				},
			] );
			if ( unattended ) {
				return textResult(
					'Not approved: nobody is watching this run, so nobody could approve it. Do not run it, and do not reach the same result another way. Go on with the rest of the task, and say in your reply what you did not run and why.'
				);
			}
			const answer = answers[ args.action ];
			if ( answer === decline ) {
				declinedActions.add( key );
			}
			return textResult(
				answer === approve
					? 'Approved.'
					: `Not approved. The user answered: "${
							answer ?? ''
					  }". Do not run it, and do not reach the same result another way. Tell the user it was not run, and end your reply by asking them what they want to do instead.`
			);
		},
		{
			annotations: READ_ONLY,
			promptSnippet: 'Ask the user to approve an action on a confirmation card',
		}
	);
}
