import { __, sprintf } from '@wordpress/i18n';
import { z } from 'zod';
import { RemoteSiteError, siteAbilityError } from './errors';
import type { RunAbility } from './site-members';
import type {
	SiteApproval,
	SiteApprovalAction,
	SiteApprovalChange,
	SiteApprovalModes,
	SiteApprovalTool,
} from './types';

// What bots in a conversation a WordPress site keeps wait for someone to approve. The site decides
// who may, and makes the change itself.

const changeSchema = z.object( { originalContent: z.string(), replacementContent: z.string() } );

// Where a text that replaces nothing goes.
const additionSchema = z.object( {
	position: z.string(),
	target_paragraph_text: z.string().optional(),
} );

const requestSchema = z.object( {
	action_id: z.string(),
	session_id: z.string().nullish(),
	summary: z.string(),
	preview: z.unknown(),
	apply_input: z.unknown(),
	allowed_decisions: z.array( z.string() ).default( [] ),
} );

const listInput = z.object( { conversation: z.string().min( 1 ) } );
const resolveInput = z.object( {
	approval: z.string().min( 1 ),
	decision: z.enum( [ 'accepted', 'rejected' ] ),
} );

const modeSchema = z.object( { mode: z.enum( [ 'ask', 'approve' ] ) } );
const modeInput = z.object( { agent: z.string().min( 1 ) } );
const personalModeSchema = modeSchema.extend( {
	source: z.enum( [ 'person', 'agent', 'default' ] ).optional(),
} );
const setModeInput = modeInput.extend( {
	mode: z.enum( [ 'ask', 'approve', 'default' ] ),
	scope: z.literal( 'agent' ).optional(),
	person: z.coerce.number().int().positive().optional(),
	tool: z.string().min( 1 ).optional(),
} );
const sharedModeSchema = modeSchema.extend( {
	rules: z
		.array( modeSchema.extend( { person: z.number().optional(), tool: z.string().optional() } ) )
		.optional(),
} );
const toolsSchema = z.object( {
	tools: z.array(
		z.object( { name: z.string(), label: z.string(), approval: z.boolean().default( false ) } )
	),
} );

const ACTIONS: readonly string[] = [
	'approvals',
	'resolveApproval',
	'approvalMode',
	'setApprovalMode',
	'approvalTools',
] satisfies SiteApprovalAction[];

export function isSiteApprovalAction( name: string ): name is SiteApprovalAction {
	return ACTIONS.includes( name );
}

function additionLabel( input: unknown ): string {
	const { position, target_paragraph_text: target } = additionSchema.safeParse( input ).data ?? {};
	if ( position === 'beginning' ) {
		return __( 'Add at the beginning' );
	}
	if ( position === 'end' ) {
		return __( 'Add at the end' );
	}
	return position === 'after_paragraph' && target
		? /* translators: %s is some of the text of a paragraph. */
		  sprintf( __( 'Add after the paragraph with “%s”' ), target )
		: __( 'Add' );
}

// The texts a change replaces, or everything the action runs with when it doesn't replace text.
function readChanges( preview: unknown, input: unknown ): SiteApprovalChange[] {
	const items = z.object( { items: z.array( changeSchema ).min( 1 ) } ).safeParse( preview );
	const single = changeSchema.safeParse( preview );
	const replaced = items.success ? items.data.items : single.success ? [ single.data ] : [];
	if ( replaced.length ) {
		return replaced.map( ( { originalContent, replacementContent } ) => ( {
			...( ! originalContent && { label: additionLabel( input ) } ),
			before: originalContent,
			after: replacementContent,
		} ) );
	}
	const text = ( value: unknown ) =>
		typeof value === 'string' ? value : JSON.stringify( value, null, 2 );
	// A tool of another plugin runs an ability with its own input. The summary says which.
	const ability = z
		.strictObject( { ability: z.string(), input: z.record( z.string(), z.unknown() ) } )
		.safeParse( input );
	const values = z
		.record( z.string(), z.unknown() )
		.safeParse( ability.success ? ability.data.input : input );
	return Object.entries( values.data ?? {} ).map( ( [ label, value ] ) => ( {
		label,
		after: text( value ),
	} ) );
}

/** What a tool answers with when the site holds its change until someone approves it. */
export function readHeldChange(
	result: unknown
): Pick< SiteApproval, 'id' | 'summary' | 'changes' > | undefined {
	const held = z
		.object( { type: z.literal( 'approval_required' ), payload: requestSchema } )
		.safeParse( result );
	if ( ! held.success ) {
		return undefined;
	}
	const { action_id, summary, preview, apply_input } = held.data.payload;
	return { id: action_id, summary, changes: readChanges( preview, apply_input ) };
}

function failureMessage( code: string | undefined ): string {
	switch ( code ) {
		case 'agents_pending_action_already_resolved':
			return __( 'Someone already decided this.' );
		case 'rest_ability_not_found':
		case 'rest_no_route':
			return __( 'Update the site’s Agents API to use this.' );
		case 'agents_pending_action_expired':
			return __( 'This request expired. Ask the bot again.' );
		case 'agents_pending_action_apply_failed':
			return __( 'The site couldn’t make the change.' );
		case 'agents_pending_action_not_found':
		case 'ability_invalid_permissions':
		case 'rest_ability_cannot_execute':
			return __( 'Your WordPress account can’t do this on the site.' );
		default:
			return __( 'The site didn’t complete the request.' );
	}
}

export async function runSiteApprovalAction(
	action: SiteApprovalAction,
	input: Record< string, string >,
	runAbility: RunAbility
): Promise< SiteApproval[] | SiteApprovalTool[] | { success: true } | SiteApprovalModes > {
	if ( action === 'approvalMode' ) {
		const { agent } = modeInput.parse( input );
		const output = await runAbility( 'agents/get-approval-mode', { agent } );
		const personal = personalModeSchema.safeParse( output );
		if ( ! personal.success ) {
			throw new RemoteSiteError( failureMessage( siteAbilityError( output ) ), 'site_approvals' );
		}
		if ( ! personal.data.source ) return personal.data;

		const scoped = await runAbility( 'agents/get-approval-mode', { agent, scope: 'agent' } );
		const shared = sharedModeSchema.safeParse( scoped );
		if ( shared.success ) {
			const { mode, rules } = shared.data;
			return {
				...personal.data,
				everyone: mode,
				// Older versions only know what counts for everyone.
				...( rules && {
					exceptions: rules
						.filter( ( { person, tool } ) => person || tool )
						.map( ( { person, tool, mode } ) => ( {
							...( person && { person: String( person ) } ),
							...( tool && { tool } ),
							mode,
						} ) ),
				} ),
			};
		}
		const code = siteAbilityError( scoped );
		if (
			code === 'ability_invalid_permissions' ||
			code === 'rest_ability_cannot_execute' ||
			code === 'ability_invalid_input'
		) {
			return personal.data;
		}
		throw new RemoteSiteError( failureMessage( code ), 'site_approvals' );
	}
	if ( action === 'setApprovalMode' ) {
		const output = await runAbility( 'agents/set-approval-mode', setModeInput.parse( input ) );
		const saved = modeSchema.safeParse( output );
		if ( saved.success ) return saved.data;
		throw new RemoteSiteError( failureMessage( siteAbilityError( output ) ), 'site_approvals' );
	}
	if ( action === 'approvalTools' ) {
		const { agent } = modeInput.parse( input );
		const output = await runAbility( 'datamachine/list-agent-tools', {
			agent_slug: agent,
			site_abilities: true,
		} );
		const listed = toolsSchema.safeParse( output );
		if ( ! listed.success ) {
			throw new RemoteSiteError( failureMessage( siteAbilityError( output ) ), 'site_approvals' );
		}
		return listed.data.tools
			.filter( ( { approval } ) => approval )
			.map( ( { name, label } ) => ( { name, label } ) );
	}
	if ( action === 'resolveApproval' ) {
		const { approval, decision } = resolveInput.parse( input );
		const output = await runAbility( 'agents/resolve-pending-action', {
			action_id: approval,
			decision,
		} );
		if ( z.object( { action_id: z.literal( approval ) } ).safeParse( output ).success ) {
			return { success: true };
		}
		throw new RemoteSiteError( failureMessage( siteAbilityError( output ) ), 'site_approvals' );
	}
	const { conversation } = listInput.parse( input );
	const output = await runAbility( 'agents/list-pending-actions', {
		filters: { session_id: conversation, status: 'pending' },
	} );
	const listed = z.object( { actions: z.array( requestSchema ) } ).safeParse( output );
	if ( ! listed.success ) {
		throw new RemoteSiteError( failureMessage( siteAbilityError( output ) ), 'site_approvals' );
	}
	return (
		listed.data.actions
			// Versions that don't know conversations return every request.
			.filter( ( request ) => request.session_id === conversation )
			.map( ( request ) => ( {
				id: request.action_id,
				summary: request.summary,
				changes: readChanges( request.preview, request.apply_input ),
				canApprove: request.allowed_decisions.includes( 'accepted' ),
				canDecline: request.allowed_decisions.includes( 'rejected' ),
			} ) )
			// The site lists the newest first.
			.reverse()
	);
}
