import { describe, expect, it } from 'vitest';
import {
	createSkillTool,
	isSkillLoaded,
	skillAlreadyLoadedResult,
} from '@studio/agent/node/tools/skill';

const skillResult = ( name: string, isError = false ) => ( {
	role: 'toolResult',
	toolName: 'Skill',
	isError,
	details: { skill: { name, description: '' } },
} );

describe( 'a skill already in the chat', () => {
	it( 'is not loaded on the first call', () => {
		expect( isSkillLoaded( [ { role: 'user' } ], 'block-content' ) ).toBe( false );
	} );

	it( 'is found when its text is still in the messages', () => {
		const messages = [ { role: 'user' }, skillResult( 'block-content' ) ];
		expect( isSkillLoaded( messages, 'block-content' ) ).toBe( true );
		expect( isSkillLoaded( messages, 'motion' ) ).toBe( false );
	} );

	it( 'is loaded again once compaction dropped its text', () => {
		const compacted = [ { role: 'user', content: 'Summary of the chat so far' } ];
		expect( isSkillLoaded( compacted, 'block-content' ) ).toBe( false );
	} );

	it( 'ignores a failed load and the short answer itself', () => {
		const messages = [
			skillResult( 'block-content', true ),
			{ role: 'toolResult', toolName: 'Skill', ...skillAlreadyLoadedResult( 'block-content' ) },
		];
		expect( isSkillLoaded( messages, 'block-content' ) ).toBe( false );
	} );

	it( 'still returns the full text from the tool, and tells the model not to repeat', async () => {
		const tool = createSkillTool()!;
		const result = await tool.handler( { name: 'block-content' } as never, {} as never );
		expect( result.details ).toMatchObject( { skill: { name: 'block-content' } } );
		expect( tool.description ).toContain( 'do not load it again' );
		expect( skillAlreadyLoadedResult( 'x' ).content[ 0 ].text ).toContain( 'already loaded' );
	} );
} );
