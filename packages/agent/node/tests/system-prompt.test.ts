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

	it( 'names the tools the model has to load, apart from the ones it has', () => {
		const prompt = buildSystemPrompt( {
			tools: [
				{ name: 'wp_cli', promptSnippet: 'Run WP-CLI commands on a running site' },
				{ name: 'site_push', promptSnippet: 'Push a site', deferred: true },
				{ name: 'site_export', deferred: true },
			],
		} );
		const [ available, toLoad ] = prompt.split( '## Tools to load first' );
		expect( available ).toContain( '- wp_cli: Run WP-CLI commands on a running site' );
		expect( available ).not.toContain( 'site_push' );
		expect( toLoad ).toContain( '`tool_search`' );
		expect( toLoad ).toContain( '- site_push: Push a site\n- site_export' );
		expect( buildSystemPrompt( { tools: [ { name: 'wp_cli' } ] } ) ).not.toContain(
			'Tools to load first'
		);
	} );

	it( "gives external agents their own intro instead of Studio Code's identity and cadence", () => {
		const prompt = buildSystemPrompt( { external: true } );
		expect( prompt ).toContain( 'Edit site files with your own file tools' );
		expect( prompt ).not.toContain( 'WordPress Studio Code' );
		expect( prompt ).not.toContain( '## Working cadence' );
	} );

	it( 'tells external agents that saving a draft with wp_cli checks its blocks', () => {
		const prompt = buildSystemPrompt( { external: true } );
		expect( prompt ).toContain( 'a draft saved that way needs no check before it' );
		expect( buildSystemPrompt( {} ) ).not.toContain( 'a draft saved that way' );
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
