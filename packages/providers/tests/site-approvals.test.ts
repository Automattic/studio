// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { readHeldChange, runSiteApprovalAction } from '../site-approvals';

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
				preview: { to: 'someone else' },
				apply_input: { to: 'ana@acme.test', copies: [ 'dana@acme.test' ] },
				allowed_decisions: [],
			} ),
			request( 'edit', {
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
			},
			{
				id: 'email',
				summary: 'Request email',
				changes: [
					{ label: 'to', after: 'ana@acme.test' },
					{ label: 'copies', after: '[\n  "dana@acme.test"\n]' },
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

it( 'says why a decision didn’t count', async () => {
	const resolve = ( output: unknown ) =>
		runSiteApprovalAction(
			'resolveApproval',
			{ approval: 'edit', decision: 'accepted' },
			async () => output
		);
	await expect( resolve( { action_id: 'edit' } ) ).resolves.toEqual( { success: true } );
	await expect( resolve( { error: 'agents_pending_action_already_resolved' } ) ).rejects.toThrow(
		'Someone already decided this.'
	);
} );
