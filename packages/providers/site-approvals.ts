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
	agent: z.string().trim().min( 1 ).optional().catch( undefined ),
	metadata: z
		.object( { tool: z.string().trim().min( 1 ) } )
		.optional()
		.catch( undefined ),
} );

const listInput = z.object( { conversation: z.string().min( 1 ) } );
const resolveInput = z.object( {
	approval: z.string().min( 1 ),
	decision: z.enum( [ 'accepted', 'rejected' ] ),
	agent: z.string().min( 1 ).optional(),
	tool: z.string().min( 1 ).optional(),
} );
const agentSlugSchema = z.object( { agent: z.object( { agent_slug: z.string().min( 1 ) } ) } );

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

// A tool of another plugin runs an ability with its own input.
const abilityInput = z.strictObject( {
	ability: z.string(),
	input: z.record( z.string(), z.unknown() ),
} );

// "Discount type" for `discount_type`.
function settingLabel( name: string ): string {
	const words = name.replace( /[_-]+/g, ' ' ).trim();
	return words.charAt( 0 ).toUpperCase() + words.slice( 1 );
}

// The site's summary of such a tool repeats its settings, shortened, after what it does:
// "Create coupon: code spring10, amount 10". They are listed in full below it.
function readSummary( summary: string, input: unknown ): string {
	const ability = abilityInput.safeParse( input );
	const starts = Object.keys( ability.data?.input ?? {} )
		.map( ( name ) => summary.indexOf( `: ${ name } ` ) )
		.filter( ( start ) => start > 0 );
	return starts.length ? summary.slice( 0, Math.min( ...starts ) ) : summary;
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
	const ability = abilityInput.safeParse( input );
	const values = z
		.record( z.string(), z.unknown() )
		.safeParse( ability.success ? ability.data.input : input );
	return Object.entries( values.data ?? {} ).map( ( [ name, value ] ) => ( {
		label: ability.success ? settingLabel( name ) : name,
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
	return {
		id: action_id,
		summary: readSummary( summary, apply_input ),
		changes: readChanges( preview, apply_input ),
	};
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

async function saveApprovalMode( input: object, runAbility: RunAbility ) {
	const output = await runAbility( 'agents/set-approval-mode', input );
	const saved = modeSchema.safeParse( output );
	if ( saved.success ) return saved.data;
	throw new RemoteSiteError( failureMessage( siteAbilityError( output ) ), 'site_approvals' );
}

export async function runSiteApprovalAction(
	action: SiteApprovalAction,
	input: Record< string, string >,
	runAbility: RunAbility
): Promise<
	SiteApproval[] | SiteApprovalTool[] | { success: true; choiceError?: string } | SiteApprovalModes
> {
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
		return saveApprovalMode( setModeInput.parse( input ), runAbility );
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
		const { approval, decision, agent, tool } = resolveInput.parse( input );
		const output = await runAbility( 'agents/resolve-pending-action', {
			action_id: approval,
			decision,
		} );
		const error = siteAbilityError( output );
		if ( error || ! z.object( { action_id: z.literal( approval ) } ).safeParse( output ).success ) {
			throw new RemoteSiteError( failureMessage( error ), 'site_approvals' );
		}
		if ( decision === 'accepted' && agent ) {
			try {
				await saveApprovalMode( { mode: 'approve', agent, ...( tool && { tool } ) }, runAbility );
			} catch ( error ) {
				return {
					success: true,
					choiceError:
						error instanceof Error && error.message ? error.message : failureMessage( undefined ),
				};
			}
		}
		return { success: true };
	}
	const { conversation } = listInput.parse( input );
	const output = await runAbility( 'agents/list-pending-actions', {
		filters: { session_id: conversation, status: 'pending' },
	} );
	const listed = z.object( { actions: z.array( requestSchema ) } ).safeParse( output );
	if ( ! listed.success ) {
		throw new RemoteSiteError( failureMessage( siteAbilityError( output ) ), 'site_approvals' );
	}
	const slugs = new Map< number, Promise< string | undefined > >();
	const agentSlug = async ( agent: string | undefined ) => {
		if ( ! agent?.startsWith( 'agent:' ) ) return agent;
		const agentId = /^agent:(\d+)$/.exec( agent );
		if ( ! agentId ) return undefined;
		const id = Number( agentId[ 1 ] );
		if ( ! Number.isSafeInteger( id ) || id < 1 ) return undefined;
		if ( ! slugs.has( id ) ) {
			slugs.set(
				id,
				runAbility( 'datamachine/get-agent', { agent_id: id } )
					.then( ( output ) => agentSlugSchema.safeParse( output ).data?.agent.agent_slug )
					// Older sites or accounts without bot access can still take a decision.
					.catch( () => undefined )
			);
		}
		return slugs.get( id );
	};
	return Promise.all(
		listed.data.actions
			// Versions that don't know conversations return every request. The site lists newest first.
			.filter( ( request ) => request.session_id === conversation )
			.reverse()
			.map( async ( request ) => {
				const agent = await agentSlug( request.agent );
				const tool = request.metadata?.tool;
				return {
					id: request.action_id,
					summary: readSummary( request.summary, request.apply_input ),
					changes: readChanges( request.preview, request.apply_input ),
					canApprove: request.allowed_decisions.includes( 'accepted' ),
					canDecline: request.allowed_decisions.includes( 'rejected' ),
					...( agent && { agent } ),
					...( tool && { tool } ),
				};
			} )
	);
}
