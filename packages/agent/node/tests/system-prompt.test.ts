import { describe, expect, it } from 'vitest';
import { getHeadlessDetails } from '@studio/agent/node/headless';
import { loadSkills } from '@studio/agent/node/skills';
import { buildSystemPrompt } from '@studio/agent/node/system-prompt';
import { resolveStudioTools, type StudioToolsOptions } from '@studio/agent/node/tools';
import { createFakeHost } from './fake-host';
import type { StudioAgentHost } from '@studio/agent/node/host';

function extractReferencedSkillNames( prompt: string ): string[] {
	return [
		...new Set( Array.from( prompt.matchAll( /`([a-z0-9-]+)` skill/g ), ( match ) => match[ 1 ] ) ),
	].sort();
}

const toolsFor = ( options: StudioToolsOptions, host: StudioAgentHost = createFakeHost() ) =>
	resolveStudioTools( host, options ).map( ( tool ) => ( {
		name: tool.name,
		promptSnippet: tool.promptSnippet,
	} ) );

describe( 'buildSystemPrompt', () => {
	it( 'routes plugin-specific feature work to the plugin recommendations skill', () => {
		const prompt = buildSystemPrompt();

		expect( prompt ).toContain( 'plugin-recommendations' );
		expect( prompt ).toContain( 'any feature that core WordPress blocks do not cleanly provide' );
		expect( prompt ).not.toContain( '## Jetpack Forms' );
		expect( prompt ).not.toContain( 'wp_cli jetpack module activate contact-form' );
	} );

	it( 'routes block markup recipes to the block content skill', () => {
		const prompt = buildSystemPrompt();

		expect( prompt ).toContain( 'block-content' );
		expect( prompt ).toContain( 'page/post content, template or template-part content' );
		expect( prompt ).not.toContain( '## Block-theme layout cascade' );
		expect( prompt ).not.toContain( 'core/post-content' );
	} );

	it( 'routes site builds to the build-site skill in every runtime', () => {
		for ( const prompt of [ buildSystemPrompt( {} ), buildSystemPrompt( { external: true } ) ] ) {
			expect( prompt ).toContain( 'load the `build-site` skill first' );
		}
	} );

	it( "carries the runbook of the active remote site's provider", () => {
		const remote = buildSystemPrompt( {
			activeSite: {
				name: 'Live',
				path: '',
				running: false,
				remoteSite: 'wpcom:123',
				url: 'https://example.wordpress.com',
			},
		} );
		const local = buildSystemPrompt( {
			activeSite: { name: 'My Site', path: '/sites/my-site', running: true },
		} );
		const runbook = loadSkills().find( ( skill ) => skill.name === 'edit-manage-remote-site' );

		expect( remote ).toContain( runbook?.body );
		expect( remote.indexOf( '## Active site' ) ).toBeLessThan(
			remote.indexOf( '## Common wp/v2 Endpoints' )
		);
		expect( local ).not.toContain( '## Common wp/v2 Endpoints' );
		expect( buildSystemPrompt( {} ) ).not.toContain( '## Common wp/v2 Endpoints' );
	} );

	it( 'states a remote site of a provider without a runbook, and carries none', () => {
		const prompt = buildSystemPrompt( {
			activeSite: {
				name: 'Blog',
				path: '',
				running: false,
				remoteSite: 'ssh:deploy@example.com:/var/www',
				url: 'https://example.com',
			},
		} );

		expect( prompt ).toContain(
			'"Blog" (ID: deploy@example.com:/var/www) at https://example.com (SSH)'
		);
		expect( prompt ).not.toContain( '## Common wp/v2 Endpoints' );
	} );

	it( 'asks before big live-site changes only when the user can confirm them', () => {
		const live = {
			name: 'Live',
			path: '',
			running: false,
			remoteSite: 'wpcom:123',
			url: 'https://example.wordpress.com',
		};
		const tools = [ { name: 'confirm_action' } ];
		const rule = 'This site is live. Call confirm_action';

		expect( buildSystemPrompt( { activeSite: live, tools } ) ).toContain( rule );
		expect( buildSystemPrompt( { activeSite: live } ) ).not.toContain( rule );
		expect( buildSystemPrompt( { activeSite: live, tools, autoMode: true } ) ).not.toContain(
			rule
		);
		expect(
			buildSystemPrompt( {
				activeSite: { name: 'My Site', path: '/sites/my-site', running: true },
				tools,
			} )
		).not.toContain( rule );
	} );

	it( 'lists the remote-site skill with what it covers, for sites the user names', () => {
		const runbook = loadSkills().find( ( skill ) => skill.name === 'edit-manage-remote-site' );

		expect( runbook?.userInvokable ).toBe( true );
		expect( runbook?.description ).toContain( 'live remote sites' );
	} );

	it( 'leaves plan questions to the hosting-plans-helper skill index entry', () => {
		const helper = loadSkills().find( ( skill ) => skill.name === 'hosting-plans-helper' );

		expect( helper?.description ).toContain( 'Load before answering ANY plan' );
		expect( buildSystemPrompt() ).not.toContain( 'hosting-plans-helper' );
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

	it( 'describes the screenshot and inspect tools for models without vision', () => {
		const withVision = buildSystemPrompt( { tools: toolsFor( { visionEnabled: true } ) } );
		expect( withVision ).toContain( 'Pair with take_screenshot' );
		expect( withVision ).not.toContain( 'You cannot view' );

		const textOnly = buildSystemPrompt( { tools: toolsFor( { visionEnabled: false } ) } );
		expect( textOnly ).toContain( 'it still sets the theme screenshot' );
		expect( textOnly ).not.toContain( 'Pair with take_screenshot' );
	} );

	it( 'lists refresh_browser only when a Studio UI is attached', () => {
		const ui = { showArtifact: () => {}, reloadPreview: () => {} };
		expect( buildSystemPrompt( { tools: toolsFor( {}, { ...createFakeHost(), ui } ) } ) ).toContain(
			'- refresh_browser:'
		);
		expect( buildSystemPrompt( { tools: toolsFor( {} ) } ) ).not.toContain( 'refresh_browser' );
	} );

	it( 'states the active site in its own section, above the user instructions', () => {
		const prompt = buildSystemPrompt( {
			userInstructions: 'Always answer in French.',
			activeSite: { name: 'My Site', path: '/sites/my-site', running: true },
		} );

		expect( prompt ).toContain( '## Active site\n\n"My Site" at /sites/my-site (running)' );
		expect( prompt.indexOf( '## Active site' ) ).toBeLessThan(
			prompt.indexOf( "## User's global instructions" )
		);
		expect( buildSystemPrompt( {} ) ).not.toContain( '## Active site' );
	} );

	it( 'states a WordPress.com active site with its ID and URL', () => {
		const prompt = buildSystemPrompt( {
			activeSite: {
				name: 'Live',
				path: '',
				running: false,
				remoteSite: 'wpcom:123',
				url: 'https://example.wordpress.com',
			},
		} );

		expect( prompt ).toContain(
			'## Active site\n\n"Live" (ID: 123) at https://example.wordpress.com (WordPress.com)'
		);
	} );

	it( 'marks a headless active site with its frontend and API endpoints', () => {
		const prompt = buildSystemPrompt( {
			activeSite: { name: 'My Site', path: '/sites/my-site/wordpress', running: true },
			activeSiteHeadless: getHeadlessDetails( {
				url: 'http://localhost:8888',
				frontend: {
					path: '/sites/my-site/frontend',
					kind: 'command',
					framework: 'next',
					port: 3000,
					api: 'graphql',
					previewSecret: 'preview-secret',
				},
			} ),
		} );

		expect( prompt ).toContain(
			'"My Site" at /sites/my-site/wordpress (running)\n\nHeadless: yes. WordPress is the backend only'
		);
		expect( prompt ).toContain(
			'- Frontend: Next.js project at /sites/my-site/frontend, served at http://localhost:3000'
		);
		expect( prompt ).toContain(
			'GraphQL at http://localhost:8888/graphql (REST also at http://localhost:8888/wp-json/wp/v2)'
		);
		expect( prompt ).not.toContain( 'preview-secret' );
		expect(
			buildSystemPrompt( {
				activeSite: { name: 'My Site', path: '/sites/my-site', running: true },
			} )
		).not.toContain( 'Headless: yes' );
	} );

	it( 'routes frontend work on a headless site to the headless-frontend skill', () => {
		const prompt = buildSystemPrompt();
		const skill = loadSkills().find( ( candidate ) => candidate.name === 'headless-frontend' );

		expect( prompt ).toContain(
			'When the active site is headless and the request is about its frontend'
		);
		expect( prompt ).toContain( 'load the `headless-frontend` skill first' );
		expect( skill?.userInvokable ).toBe( false );
		expect( skill?.body ).toContain( 'frontend_restart' );
	} );

	it( "names the active site's design system when it has a DESIGN.md", () => {
		const prompt = buildSystemPrompt( {
			activeSite: { name: 'Designed', path: '/sites/designed', running: false },
			activeSiteDesignPath: '/sites/designed/DESIGN.md',
		} );
		expect( prompt ).toContain(
			'"Designed" at /sites/designed (stopped), design system: /sites/designed/DESIGN.md'
		);
	} );

	it( "names the folder where Studio saves the active site's email", () => {
		const prompt = buildSystemPrompt( {
			activeSite: { id: 'site-1', name: 'Mailer', path: '/sites/mailer', running: true },
			activeSiteEmailPath: '/email/site-1',
		} );

		expect( prompt ).toContain(
			'"Mailer" at /sites/mailer (running), email it sends: /email/site-1 (one .eml file per message)'
		);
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
