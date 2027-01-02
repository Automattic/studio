import { __ } from '@wordpress/i18n';
import { textResult } from './utils';
import type { AnyStudioAgentTool, ToolConfirmation, ToolResult } from './define-tool';
import type { StudioAgentHost } from '@studio/agent/core/host';
import type { AskUserHandler } from '@studio/agent/core/types';

export interface ConfirmationOptions {
	onAskUser: AskUserHandler;
	// Nobody is there to answer: the card is still recorded through `onAskUser`, and it is declined.
	unattended?: boolean;
	// What the user declined since their last message, which isn't asked again.
	declinedActions?: Set< string >;
}

/**
 * Shows the user a confirmation card and waits for the answer. Returns nothing when they approve,
 * and otherwise what the agent is told in place of the action's result.
 */
export async function askForApproval(
	{ question, details = [] }: ToolConfirmation,
	{ onAskUser, unattended = false, declinedActions }: ConfirmationOptions
): Promise< ToolResult | undefined > {
	const key = JSON.stringify( [ question, details ] );
	if ( declinedActions?.has( key ) ) {
		return {
			...textResult( 'Not approved. The user already declined this action.' ),
			terminate: true,
		};
	}
	const approve = __( 'Approve' );
	const decline = __( 'Decline' );
	const answers = await onAskUser( [
		{
			question,
			options: [
				{ label: approve, description: '' },
				{ label: decline, description: '' },
			],
			confirmation: { details },
		},
	] );
	if ( unattended ) {
		return textResult(
			'Not approved: nobody is watching this run, so nobody could approve it. Do not run it, and do not reach the same result another way. Go on with the rest of the task, and say in your reply what you did not run and why.'
		);
	}
	const answer = answers[ question ];
	if ( answer === approve ) {
		return undefined;
	}
	if ( answer === decline ) {
		declinedActions?.add( key );
	}
	return textResult(
		`Not approved. The user answered: "${
			answer ?? ''
		}". Do not run it, and do not reach the same result another way. Tell the user it was not run, and end your reply by asking them what they want to do instead.`
	);
}

/**
 * The tools of a turn, where each one that has a confirmation shows its card and runs only once the
 * user approves. Sites the turn itself created are the agent's own, so deleting those needs no card.
 */
export function withConfirmations< TTool extends AnyStudioAgentTool >(
	tools: TTool[],
	host: StudioAgentHost,
	options: ConfirmationOptions
): TTool[] {
	const createdSites = new Set< string >();
	return tools.map( ( tool ) => ( {
		...tool,
		execute: async ( toolCallId, params, signal, onUpdate ) => {
			const confirmation = await tool.confirmation?.( params, host, createdSites );
			const refusal = confirmation && ( await askForApproval( confirmation, options ) );
			if ( refusal ) {
				return refusal;
			}
			signal?.throwIfAborted();
			const result = await tool.execute( toolCallId, params, signal, onUpdate );
			const { createdSite } = ( result.details ?? {} ) as { createdSite?: string };
			if ( createdSite ) {
				createdSites.add( createdSite );
			}
			return result;
		},
	} ) );
}
