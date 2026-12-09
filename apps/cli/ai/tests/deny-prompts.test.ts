import { createConfirmActionTool } from '@studio/agent/node/tools/confirm-action';
import { describe, expect, it } from 'vitest';
import { denyPrompts } from 'cli/ai/deny-prompts';

describe( 'denyPrompts', () => {
	it( 'declines a confirmation card and leaves a question unanswered', async () => {
		const answers = await denyPrompts( [
			{ question: 'Delete “Blog”', options: [], confirmation: { details: [ 'Blog' ] } },
			{ question: 'Which theme?', options: [] },
		] );

		expect( answers[ 'Delete “Blog”' ] ).toMatch( /^Denied: this run is unattended/ );
		expect( answers[ 'Which theme?' ] ).toMatch( /^No answer: this run is unattended/ );
	} );

	it( 'makes confirm_action answer that the action was not approved', async () => {
		const tool = createConfirmActionTool( denyPrompts, { autoMode: false } );

		const result = await tool.handler( { action: 'Delete “Blog”', details: [ 'Blog' ] }, {
			host: {},
			onProgress: () => {},
		} as never );

		expect( result.content ).toEqual( [
			expect.objectContaining( { text: expect.stringMatching( /^Not approved\..*unattended/ ) } ),
		] );
	} );
} );
