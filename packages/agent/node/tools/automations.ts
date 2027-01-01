import { dataResult, textResult } from '@studio/agent/core/tools/utils';
import {
	defineTool,
	LOCAL_CHANGE,
	LOCAL_OVERWRITE,
	READ_ONLY,
} from '@studio/agent/core/tools/define-tool';
import { isSingleRun } from '@studio/common/sites/organization-bots';
import { __, sprintf } from '@wordpress/i18n';
import { Type } from 'typebox';
import type { Automations } from '@studio/agent/core/system-prompt';
import type { AskUserHandler } from '@studio/agent/core/types';

const formatTime = ( seconds: number ) =>
	new Date( seconds * 1000 ).toLocaleString( undefined, {
		weekday: 'long',
		month: 'long',
		day: 'numeric',
		hour: 'numeric',
		minute: '2-digit',
	} );

// Each run is a whole reply, which costs credits.
const SHORTEST = 15 * 60;

/** Lets a bot do things by itself on a schedule, once the user agrees to each. */
export const createAutomationTools = (
	{ list, sources, preview, save, pause, delete: remove }: Automations,
	// Without it, nobody is there to agree.
	onAskUser?: AskUserHandler
) => {
	const isApproved = async ( question: string, details: string[] ) => {
		const approve = __( 'Approve' );
		const answers = await onAskUser?.( [
			{
				question,
				options: [
					{ label: approve, description: '' },
					{ label: __( 'Decline' ), description: '' },
				],
				confirmation: { details },
			},
		] );
		return answers?.[ question ] === approve;
	};
	const declined = () =>
		textResult(
			onAskUser
				? 'Not approved. Nothing changed. Ask the user what they want instead.'
				: 'Not approved: nobody is here to approve it. Nothing changed. Say so in your reply.'
		);

	return [
		defineTool(
			'list_automations',
			'Lists your automations: what you do by yourself on a schedule.',
			{},
			async () =>
				dataResult( {
					automations: ( await list() ).map(
						( { id, name, message, source, schedule, when, ...rest } ) => ( {
							id,
							name,
							message,
							source: source ?? undefined,
							schedule,
							when,
							paused: rest.paused,
							next: rest.next && formatTime( rest.next ),
							last: rest.last && formatTime( rest.last ),
						} )
					),
				} ),
			{ annotations: READ_ONLY, promptSnippet: 'List what you do on a schedule' }
		),
		defineTool(
			'list_automation_sources',
			'Lists what an automation can read before it messages you, such as a blog’s feed, with the settings of each.',
			{},
			async () => dataResult( { sources: await sources() } ),
			{ annotations: READ_ONLY, promptSnippet: 'List what an automation can read first' }
		),
		defineTool(
			'save_automation',
			'Adds or changes an automation: something you do by yourself again and again on a schedule, or once at a later time, such as a reminder. The user sees it on a card and approves it first, so don’t ask before. Each run sends you `message` in this chat, where you reply. It runs only while WordPress Studio is open, and catches up once when that opens later. One for a single run is gone once it has run.',
			{
				automation: Type.Optional(
					Type.String( { description: 'The id of the one to change. Leave out to add one.' } )
				),
				name: Type.String( { minLength: 1, description: 'A short name in the user’s language.' } ),
				message: Type.String( {
					minLength: 1,
					description: 'What to do on each run, in the user’s language, as they would ask you.',
				} ),
				source: Type.Optional(
					Type.Object(
						{
							type: Type.String( { description: 'A `type` from list_automation_sources.' } ),
							settings: Type.Record(
								Type.String(),
								Type.Union( [ Type.String(), Type.Number(), Type.Boolean() ] ),
								{ description: 'Values for its settings, by their keys.' }
							),
						},
						{
							description:
								'What to read first, for a job about something new elsewhere. Each run sends you only what is new since the last one, below `message`, or does nothing when nothing is, which costs no credits. Leave out for a job without one.',
						}
					)
				),
				schedule: Type.String( {
					description:
						'A cron expression with five fields, in the user’s own time, such as `0 9 * * 1`. At most every 15 minutes. For a single run, its date and time instead, such as `2027-01-04 09:00`.',
				} ),
				when: Type.String( {
					minLength: 1,
					description:
						'The same schedule in words, in the user’s language, such as “Every Monday at 9:00”.',
				} ),
			},
			async ( { automation, ...change } ) => {
				const { next, reads, details = [] } = await preview( change.schedule, change.source );
				const [ first, second ] = next;
				if ( ! first ) {
					throw new Error(
						`That schedule isn’t a cron expression or a date and time to come. It’s ${ new Date().toString() } now.`
					);
				}
				if ( second && second - first < SHORTEST ) {
					throw new Error( 'An automation runs at most every 15 minutes.' );
				}
				const once = isSingleRun( change.schedule );
				if ( once ) {
					// Words like “tomorrow” would be wrong a day later.
					change.when = sprintf(
						/* translators: %s: a date and time */
						__( 'Once: %s' ),
						formatTime( first )
					);
				}
				const paused = ( await list() ).some( ( { id, paused } ) => id === automation && paused );
				const approved = await isApproved(
					sprintf(
						automation
							? /* translators: %s: an automation's name */
							  __( 'Change the automation “%s”?' )
							: /* translators: %s: an automation's name */
							  __( 'Add the automation “%s”?' ),
						change.name
					),
					[
						change.when,
						paused
							? __( 'It stays paused until you resume it.' )
							: once
							? undefined
							: sprintf(
									/* translators: %s: a date and time */
									__( 'Next run: %s' ),
									formatTime( first )
							  ),
						...( reads
							? [
									sprintf(
										/* translators: %s: a web address */
										__( 'Reads %s first. When nothing is new there, it does nothing.' ),
										reads
									),
									...details,
							  ]
							: [] ),
						change.message,
						__( 'It replies in this chat, and only runs while WordPress Studio is open.' ),
					].filter( ( detail ) => detail !== undefined )
				);
				if ( ! approved ) {
					return declined();
				}
				await save( automation, change );
				return textResult(
					paused
						? 'Saved. It’s paused and doesn’t run until it’s resumed.'
						: `Saved. It runs next on ${ formatTime( first ) }.`
				);
			},
			{ annotations: LOCAL_CHANGE, promptSnippet: 'Do something by yourself on a schedule' }
		),
		defineTool(
			'change_automation',
			'Pauses, resumes or deletes one of your automations.',
			{
				automation: Type.String( { description: 'Its id, from list_automations.' } ),
				action: Type.Enum( [ 'pause', 'resume', 'delete' ] ),
			},
			async ( { automation, action } ) => {
				if ( action === 'delete' ) {
					await remove( automation );
					return textResult( 'Deleted.' );
				}
				if ( action === 'resume' && ! onAskUser ) {
					return declined();
				}
				await pause( automation, action === 'pause' );
				return textResult( action === 'pause' ? 'Paused.' : 'Resumed.' );
			},
			{ annotations: LOCAL_OVERWRITE, promptSnippet: 'Pause, resume or delete an automation' }
		),
	];
};
