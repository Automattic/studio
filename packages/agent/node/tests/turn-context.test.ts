import { describe, expect, it } from 'vitest';
import { findSkill } from '@studio/agent/core/skills';
import { buildTurnContext } from '@studio/agent/core/system-prompt';

const LIVE = {
	name: 'Live',
	path: '',
	running: false,
	remoteSite: 'wpcom:123',
	url: 'https://example.wordpress.com',
};

describe( 'buildTurnContext', () => {
	it( 'states a local site with its design system, email folder and facts', () => {
		expect(
			buildTurnContext( {
				activeSite: {
					id: 'site-1',
					name: 'Mailer',
					path: '/sites/mailer',
					running: true,
					url: 'http://localhost:8890',
				},
				designPath: '/sites/mailer/DESIGN.md',
				emailPath: '/email/site-1',
				facts: [ 'WordPress 7.2.', "Active theme: ipsum, WordPress 7.2's default theme." ],
			} )
		).toBe(
			[
				'<studio-context>',
				'## Active site',
				'',
				'"Mailer" at /sites/mailer (running at http://localhost:8890), design system: /sites/mailer/DESIGN.md, email it sends: /email/site-1 (one .eml file per message)',
				'WordPress 7.2.',
				"Active theme: ipsum, WordPress 7.2's default theme.",
				'</studio-context>',
			].join( '\n' )
		);
	} );

	it( 'states a stopped local site', () => {
		expect(
			buildTurnContext( {
				activeSite: { name: 'My Site', path: '/sites/my-site', running: false },
			} )
		).toBe(
			'<studio-context>\n## Active site\n\n"My Site" at /sites/my-site (stopped)\n</studio-context>'
		);
	} );

	it( "states a live site and names its provider's skill, without its runbook or a confirm rule", () => {
		const context = buildTurnContext( { activeSite: LIVE } );

		expect( context ).toBe(
			[
				'<studio-context>',
				'## Active site',
				'',
				'"Live" (ID: 123) at https://example.wordpress.com, live on WordPress.com',
				'Skill: edit-manage-remote-site',
				'</studio-context>',
			].join( '\n' )
		);
		expect( context ).not.toContain( findSkill( 'edit-manage-remote-site' )?.body );
		expect( context ).not.toContain( 'confirm_action' );
	} );

	it( 'states an SSH site with its folders on the server and names its skill', () => {
		const context = buildTurnContext( {
			activeSite: {
				name: 'Blog',
				path: '',
				running: false,
				remoteSite: 'ssh:deploy@example.com:/var/www',
				url: 'https://example.com',
			},
			liveSite: { path: '/var/www', drafts: '/home/deploy/.studio-sync/drafts' },
		} );

		expect( context ).toContain(
			'"Blog" (ID: deploy@example.com:/var/www) at https://example.com'
		);
		expect( context ).toContain(
			'its files are in /var/www, and drafts go in /home/deploy/.studio-sync/drafts'
		);
		expect( context ).toContain( 'Skill: edit-manage-ssh-site' );
		expect( context ).not.toContain( findSkill( 'edit-manage-ssh-site' )?.body );
	} );

	it( "names the server's skill for a WordPress.com site whose server the host opened", () => {
		const context = buildTurnContext( {
			activeSite: LIVE,
			liveSite: { path: '/srv/htdocs', drafts: '/srv/htdocs/.studio-sync/drafts' },
		} );

		expect( context ).toContain( 'Skill: edit-manage-ssh-site' );
		expect( context ).not.toContain( 'Skill: edit-manage-remote-site' );
	} );

	it( 'is empty without an active site', () => {
		expect( buildTurnContext( {} ) ).toBe( '' );
	} );
} );
