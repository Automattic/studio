import { describe, expect, it } from 'vitest';
import { CLI_CLIENT } from '@studio/agent/core/clients';
import { loadSkills } from '@studio/agent/core/skills';
import { STUDIO_AGENT_FILE } from '@studio/agent/core/studio-agent-instructions';
import { buildSystemPrompt } from '@studio/agent/core/system-prompt';
import { resolveStudioTools, type StudioToolsOptions } from '@studio/agent/node/tools';
import { createFakeHost } from './fake-host';

function extractReferencedSkillNames( prompt: string ): string[] {
	return [
		...new Set( Array.from( prompt.matchAll( /`([a-z0-9-]+)` skill/g ), ( match ) => match[ 1 ] ) ),
	].sort();
}

const toolsFor = ( options: StudioToolsOptions ) =>
	resolveStudioTools( createFakeHost(), options ).map( ( tool ) => ( {
		name: tool.name,
		promptSnippet: tool.promptSnippet,
	} ) );

describe( 'buildSystemPrompt', () => {
	it( 'tells an external agent when to load the skills its app and tools do not list', () => {
		const prompt = buildSystemPrompt( { external: true, hostSkills: [ 'imagery' ] } );
		const listed = Array.from( prompt.matchAll( /^- ([a-z-]+): .*[Ll]oad (?:it )?before/gm ) );
		expect( listed.map( ( match ) => match[ 1 ] ) ).toEqual(
			expect.arrayContaining( [ 'block-content', 'plugin-recommendations', 'visual-design' ] )
		);
		expect( prompt ).not.toContain( '- imagery:' );
	} );

	it( 'sends live-site work to the skill the Active site context names', () => {
		for ( const prompt of [
			buildSystemPrompt(),
			buildSystemPrompt( { bot: { name: 'WordPress Studio', files: [], isStudio: true } } ),
		] ) {
			expect( prompt ).toContain(
				'Before changing a live site, load the skill the Active site context names.'
			);
		}
	} );

	it( 'references only bundled skills', () => {
		const availableSkillNames = new Set( loadSkills().map( ( skill ) => skill.name ) );
		const missingSkillNames = extractReferencedSkillNames( buildSystemPrompt() ).filter(
			( skillName ) => ! availableSkillNames.has( skillName )
		);

		expect( missingSkillNames ).toEqual( [] );
	} );

	it( 'lists the registered tools that have a snippet', () => {
		const prompt = buildSystemPrompt( {
			tools: [
				{ name: 'wp_cli', promptSnippet: 'Run WP-CLI commands on a running site' },
				{ name: 'hidden' },
			],
		} );
		expect( prompt ).toContain(
			'## Available tools\n\n- wp_cli: Run WP-CLI commands on a running site'
		);
		expect( prompt ).not.toContain( '- hidden' );
	} );

	it( "gives external agents their own intro instead of Studio Code's identity and cadence", () => {
		const prompt = buildSystemPrompt( { external: true } );
		expect( prompt ).toContain( 'Edit site files with your own file tools' );
		expect( prompt ).not.toContain( 'WordPress Studio Code' );
		expect( prompt ).not.toContain( '## Working cadence' );
	} );

	// WordPress.com's AI proxy refuses Studio prompts whose opening it doesn't list.
	it( 'opens a bot’s prompt as WordPress Studio, then says who the bot is', () => {
		const prompt = buildSystemPrompt( { bot: { name: 'Ledger', files: [] } } );
		expect( prompt.startsWith( 'You are WordPress Studio, built by Automattic. ' ) ).toBe( true );
		expect( prompt ).toContain( 'In this chat you are Ledger' );
	} );

	it( 'builds the Studio agent’s prompt like any other bot’s, with the instructions it ships with', () => {
		const files = [ { filename: 'SOUL.md', layer: 'agent', content: 'Likes tea.' } ];
		const bot = ( own: typeof files ) =>
			buildSystemPrompt( { bot: { name: 'WordPress Studio', files: own } } );
		const [ start, end ] = bot( files ).split( '<file name="SOUL.md"' );
		const prompt = bot( [ STUDIO_AGENT_FILE, ...files ] );
		expect( prompt.startsWith( `${ start }<file name="AGENT.md"` ) ).toBe( true );
		expect( prompt.endsWith( end ) ).toBe( true );
		expect( prompt ).toContain( '## Working cadence' );
	} );

	it( 'gives a bot the shared rules without Studio Code’s own instructions', () => {
		const prompt = buildSystemPrompt( { bot: { name: 'Ledger', files: [] } } );
		expect( prompt ).toContain( 'A request works on exactly one site' );
		expect( prompt ).not.toMatch( /You manage and modify|Working cadence|Pressable/ );
	} );

	it( 'gives a bot its channel’s instructions after its own files', () => {
		const files = [ { filename: 'SOUL.md', layer: 'agent', content: 'Likes tea.' } ];
		const prompt = buildSystemPrompt( {
			bot: { name: 'Ledger', files },
			channelInstructions: 'Answer in French.',
		} );
		expect( prompt.indexOf( 'Answer in French.' ) ).toBeGreaterThan( prompt.indexOf( '</file>' ) );
	} );

	it( 'describes the screenshot and inspect tools for models without vision', () => {
		const withVision = buildSystemPrompt( { tools: toolsFor( { visionEnabled: true } ) } );
		expect( withVision ).toContain( 'Pair with take_screenshot' );
		expect( withVision ).not.toContain( 'You cannot view' );

		const textOnly = buildSystemPrompt( { tools: toolsFor( { visionEnabled: false } ) } );
		expect( textOnly ).toContain( 'it still sets the theme screenshot' );
		expect( textOnly ).not.toContain( 'Pair with take_screenshot' );
	} );

	it( 'names no site tool outside the tool list, since Studio Cloud has none', () => {
		expect(
			buildSystemPrompt( { tools: [ { name: 'wp_cli', promptSnippet: 'Run WP-CLI' } ] } )
		).not.toMatch( /site_(list|info|create|start)/ );
	} );

	it( 'says where the user talks to Studio Code from', () => {
		expect( buildSystemPrompt( { client: CLI_CLIENT } ) ).toContain(
			'generate content for these sites. You are replying in WordPress Studio CLI.'
		);
		expect( buildSystemPrompt() ).not.toContain( 'You are replying in' );
	} );

	it( 'appends the user global instructions when set', () => {
		const prompt = buildSystemPrompt( { userInstructions: 'Always answer in French.' } );
		expect( prompt ).toContain( "## User's global instructions" );
		expect( prompt ).toContain( 'Always answer in French.' );
		expect( buildSystemPrompt( {} ) ).not.toContain( "## User's global instructions" );
	} );

	it( 'truncates oversized global instructions with a visible notice', () => {
		const prompt = buildSystemPrompt( { userInstructions: 'a'.repeat( 20_000 ) } );

		expect( prompt ).toContain( 'was truncated here' );
		expect( prompt ).not.toContain( 'a'.repeat( 17_000 ) );
	} );
} );
