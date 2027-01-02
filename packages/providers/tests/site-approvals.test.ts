// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { readHeldChange, runSiteApprovalAction } from '../site-approvals';
import type { SiteApproval } from '../types';

const request = ( id: string, values: object = {} ) => ( {
	action_id: id,
	session_id: 'c1',
	summary: `Request ${ id }`,
	preview: null,
	apply_input: null,
	allowed_decisions: [ 'accepted', 'rejected' ],
	...values,
} );

it( 'lists the conversation’s requests with what each would change', async () => {
	const runAbility = vi.fn( async () => ( {
		actions: [
			request( 'elsewhere', { session_id: 'c2' } ),
			request( 'email', {
				summary: 'Email a receipt: send_to ana@acme.test',
				preview: { to: 'someone else' },
				apply_input: {
					ability: 'shop/email',
					input: { send_to: 'ana@acme.test', copies: [ 'dana@acme.test' ] },
				},
				allowed_decisions: [],
			} ),
			request( 'edit', {
				agent: 'ledger',
				metadata: { tool: 'edit_post' },
				preview: { items: [ { originalContent: 'Old', replacementContent: 'New' } ] },
				allowed_decisions: [ 'rejected' ],
			} ),
		],
	} ) );
	expect( await runSiteApprovalAction( 'approvals', { conversation: 'c1' }, runAbility ) ).toEqual(
		[
			{
				id: 'edit',
				summary: 'Request edit',
				changes: [ { before: 'Old', after: 'New' } ],
				canApprove: false,
				canDecline: true,
				agent: 'ledger',
				tool: 'edit_post',
			},
			{
				id: 'email',
				summary: 'Email a receipt',
				changes: [
					{ label: 'Send to', after: 'ana@acme.test' },
					{ label: 'Copies', after: '[\n  "dana@acme.test"\n]' },
				],
				canApprove: false,
				canDecline: false,
			},
		]
	);
	expect( runAbility ).toHaveBeenCalledWith( 'agents/list-pending-actions', {
		filters: { session_id: 'c1', status: 'pending' },
	} );
} );

it.each( [
	[ { position: 'beginning' }, 'Add at the beginning' ],
	[ { position: 'end', target_paragraph_text: '' }, 'Add at the end' ],
	[
		{ position: 'after_paragraph', target_paragraph_text: 'Our story' },
		'Add after the paragraph with “Our story”',
	],
	[ null, 'Add' ],
] )( 'says where a held change adds text: %j', ( apply_input, label ) => {
	const preview = { items: [ { originalContent: '', replacementContent: 'New' } ] };
	expect(
		readHeldChange( {
			type: 'approval_required',
			payload: request( 'insert', { preview, apply_input } ),
		} )
	).toEqual( {
		id: 'insert',
		summary: 'Request insert',
		changes: [ { label, before: '', after: 'New' } ],
	} );
} );

it( 'reads the personal and bot approval modes separately', async () => {
	const runAbility = vi
		.fn()
		.mockResolvedValueOnce( { mode: 'ask', source: 'person' } )
		.mockResolvedValueOnce( {
			mode: 'approve',
			rules: [ { mode: 'approve' }, { person: 7, tool: 'refund', mode: 'ask' } ],
		} );
	await expect(
		runSiteApprovalAction( 'approvalMode', { agent: 'ledger' }, runAbility )
	).resolves.toEqual( {
		mode: 'ask',
		source: 'person',
		everyone: 'approve',
		exceptions: [ { person: '7', tool: 'refund', mode: 'ask' } ],
	} );
	expect( runAbility.mock.calls ).toEqual( [
		[ 'agents/get-approval-mode', { agent: 'ledger' } ],
		[ 'agents/get-approval-mode', { agent: 'ledger', scope: 'agent' } ],
	] );
} );

it.each( [
	'ability_invalid_permissions',
	'rest_ability_cannot_execute',
	'ability_invalid_input',
] )( 'keeps only the personal mode when the scoped read returns %s', async ( error ) => {
	const personal = { mode: 'ask', source: 'agent' };
	const runAbility = vi.fn().mockResolvedValueOnce( personal ).mockResolvedValueOnce( { error } );
	await expect(
		runSiteApprovalAction( 'approvalMode', { agent: 'ledger' }, runAbility )
	).resolves.toEqual( personal );
} );

it( 'does not hide other failures of the scoped read', async () => {
	const runAbility = vi
		.fn()
		.mockResolvedValueOnce( { mode: 'ask', source: 'default' } )
		.mockResolvedValueOnce( { error: 'rest_no_route' } );
	await expect(
		runSiteApprovalAction( 'approvalMode', { agent: 'ledger' }, runAbility )
	).rejects.toThrow( 'Update the site’s Agents API to use this.' );
} );

it( 'passes the scope when saving the bot’s mode', async () => {
	const runAbility = vi.fn().mockResolvedValue( { mode: 'approve' } );
	const input = { agent: 'ledger', mode: 'default', scope: 'agent', person: '7', tool: 'refund' };
	await expect( runSiteApprovalAction( 'setApprovalMode', input, runAbility ) ).resolves.toEqual( {
		mode: 'approve',
	} );
	expect( runAbility ).toHaveBeenCalledWith( 'agents/set-approval-mode', { ...input, person: 7 } );
} );

it( 'lists only the tools a person can be asked about', async () => {
	const tools = [
		{ name: 'refund', label: 'Refund order', approval: true },
		{ name: 'search', label: 'Search', approval: false },
		{ name: 'older', label: 'From an older version' },
	];
	await expect(
		runSiteApprovalAction( 'approvalTools', { agent: 'ledger' }, async () => ( { tools } ) )
	).resolves.toEqual( [ { name: 'refund', label: 'Refund order' } ] );
} );

it.each( [ 'this kind', 'everything' ] )(
	'approves first, then saves a choice for %s',
	async ( kind ) => {
		const runAbility = vi
			.fn()
			.mockResolvedValueOnce( {
				actions: [
					request( 'edit', {
						agent: 'agent:42',
						metadata: { tool: 'edit_post' },
					} ),
				],
			} )
			.mockResolvedValueOnce( { agent: { agent_slug: 'ledger' } } )
			.mockResolvedValueOnce( { action_id: 'edit' } )
			.mockResolvedValueOnce( { mode: 'approve' } );
		const listed = await runSiteApprovalAction( 'approvals', { conversation: 'c1' }, runAbility );
		expect( listed ).toMatchObject( [ { id: 'edit', agent: 'ledger', tool: 'edit_post' } ] );
		const [ approval ] = listed as SiteApproval[];
		const tool = kind === 'this kind' && { tool: approval.tool! };
		await expect(
			runSiteApprovalAction(
				'resolveApproval',
				{
					approval: approval.id,
					decision: 'accepted',
					agent: approval.agent!,
					...tool,
				},
				runAbility
			)
		).resolves.toEqual( { success: true } );
		expect( runAbility.mock.calls.slice( 1 ) ).toEqual( [
			[ 'datamachine/get-agent', { agent_id: 42 } ],
			[ 'agents/resolve-pending-action', { action_id: 'edit', decision: 'accepted' } ],
			[
				'agents/set-approval-mode',
				{ agent: 'ledger', mode: 'approve', ...( kind === 'this kind' && { tool: 'edit_post' } ) },
			],
		] );
	}
);

it( 'says why a decision didn’t count and saves no choice', async () => {
	const runAbility = vi
		.fn()
		.mockResolvedValue( { error: 'agents_pending_action_already_resolved' } );
	await expect(
		runSiteApprovalAction(
			'resolveApproval',
			{
				approval: 'edit',
				decision: 'accepted',
				agent: 'ledger',
				tool: 'edit_post',
			},
			runAbility
		)
	).rejects.toThrow( 'Someone already decided this.' );
	expect( runAbility.mock.calls ).toEqual( [
		[ 'agents/resolve-pending-action', { action_id: 'edit', decision: 'accepted' } ],
	] );
} );
