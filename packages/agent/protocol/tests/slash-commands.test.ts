import { describe, expect, it } from 'vitest';
import {
	buildSkillInvocationPrompt,
	expandSkillCommandPrompt,
	getAiSkillCommands,
	getSlashCommandMatches,
	resolveSkillFromPrompt,
} from '@studio/agent/protocol/slash-commands';

describe( 'expandSkillCommandPrompt', () => {
	it( 'expands only the bare command and passes arguments through untouched', () => {
		expect( expandSkillCommandPrompt( '/feedback' ) ).toBe(
			buildSkillInvocationPrompt( 'feedback' )
		);
		expect( expandSkillCommandPrompt( '/feedback the preview did not reload' ) ).toBe(
			'/feedback the preview did not reload'
		);
		expect( expandSkillCommandPrompt( 'Fix the header' ) ).toBe( 'Fix the header' );
	} );
} );

describe( 'resolveSkillFromPrompt', () => {
	it( 'resolves the bare slash form the `studio ui` server forwards untouched', () => {
		expect( resolveSkillFromPrompt( '/rank-me-up' ) ).toBe( 'rank-me-up' );
	} );

	it( 'resolves the expanded form the desktop sends after expanding before the fork', () => {
		expect( resolveSkillFromPrompt( buildSkillInvocationPrompt( 'rank-me-up' ) ) ).toBe(
			'rank-me-up'
		);
	} );

	it( 'ignores surrounding whitespace', () => {
		expect( resolveSkillFromPrompt( '  /annotate  ' ) ).toBe( 'annotate' );
	} );

	it( 'returns undefined for an ordinary prompt', () => {
		expect( resolveSkillFromPrompt( 'Fix the header on my site' ) ).toBeUndefined();
	} );

	// The name is reported to analytics, so prompt text must never leak out through it.
	it( 'returns undefined for slash text that is not a known skill', () => {
		expect( resolveSkillFromPrompt( '/not-a-skill' ) ).toBeUndefined();
		expect( resolveSkillFromPrompt( '/rank-me-upgrade' ) ).toBeUndefined();
		expect( resolveSkillFromPrompt( '/../../etc/passwd' ) ).toBeUndefined();
	} );

	it( 'resolves a command followed by arguments to the catalog name only', () => {
		expect( resolveSkillFromPrompt( '/feedback the preview did not reload' ) ).toBe( 'feedback' );
		expect( resolveSkillFromPrompt( '/liberate https://example.com' ) ).toBe( 'liberate' );
	} );

	it( 'does not treat a prompt merely mentioning a skill as an invocation', () => {
		expect( resolveSkillFromPrompt( 'What does the /rank-me-up skill do?' ) ).toBeUndefined();
	} );

	it( 'returns undefined for an empty prompt', () => {
		expect( resolveSkillFromPrompt( '' ) ).toBeUndefined();
		expect( resolveSkillFromPrompt( '   ' ) ).toBeUndefined();
	} );
} );

describe( 'getSlashCommandMatches', () => {
	it( 'is closed for an empty string', () => {
		const result = getSlashCommandMatches( '', null );
		expect( result.open ).toBe( false );
		expect( result.matches ).toEqual( [] );
	} );

	it( 'opens with every command for a lone slash', () => {
		const result = getSlashCommandMatches( '/', null );
		expect( result.open ).toBe( true );
		expect( result.matches ).toEqual( getAiSkillCommands() );
	} );

	it( 'filters by case-insensitive substring (including the start)', () => {
		const result = getSlashCommandMatches( '/an', null );
		expect( result.open ).toBe( true );
		// `annotate` starts with it; `need-for-speed` has it in its description
		// ("performance"); `rank-me-up` contains it in the middle.
		expect( result.matches.map( ( command ) => command.name ) ).toEqual( [
			'annotate',
			'need-for-speed',
			'rank-me-up',
		] );
	} );

	it( 'matches the feedback command by name and by what it reports', () => {
		for ( const input of [ '/feed', '/bug' ] ) {
			const result = getSlashCommandMatches( input, null );
			expect( result.open ).toBe( true );
			expect( result.matches.map( ( command ) => command.name ) ).toEqual( [ 'feedback' ] );
		}
	} );

	it( 'matches a substring in the middle of a name', () => {
		const result = getSlashCommandMatches( '/speed', null );
		expect( result.open ).toBe( true );
		expect( result.matches.map( ( command ) => command.name ) ).toEqual( [ 'need-for-speed' ] );
	} );

	it( 'keeps matching as a hyphenated name is typed out', () => {
		const result = getSlashCommandMatches( '/need-for', null );
		expect( result.open ).toBe( true );
		expect( result.matches.map( ( command ) => command.name ) ).toEqual( [ 'need-for-speed' ] );
	} );

	it( 'matches a substring of a command description, including partial input', () => {
		for ( const input of [ '/migrate', '/mig' ] ) {
			const result = getSlashCommandMatches( input, null );
			expect( result.open ).toBe( true );
			expect( result.matches.map( ( command ) => command.name ) ).toEqual( [ 'liberate' ] );
		}
	} );

	it( 'puts the entry whose name the fragment is exactly first', () => {
		const autoStart = { name: 'auto-start', description: 'Start stopped sites.' };
		const auto = { name: 'auto', description: 'Run destructive actions without asking.' };
		expect(
			getSlashCommandMatches( '/auto', null, [ autoStart, auto ], [] ).matches.map(
				( command ) => command.name
			)
		).toEqual( [ 'auto', 'auto-start' ] );
	} );

	it( 'matches descriptions case-insensitively', () => {
		const result = getSlashCommandMatches( '/MIGRATE', null );
		expect( result.open ).toBe( true );
		expect( result.matches.map( ( command ) => command.name ) ).toEqual( [ 'liberate' ] );
	} );

	it( 'opens for a slash token that follows earlier text and a space', () => {
		const result = getSlashCommandMatches( 'fix my site /sp', null );
		expect( result.open ).toBe( true );
		expect( result.matches.map( ( command ) => command.name ) ).toEqual( [ 'need-for-speed' ] );
	} );

	it( 'stays closed for a slash glued to the end of a word', () => {
		const result = getSlashCommandMatches( 'path/to', null );
		expect( result.open ).toBe( false );
		expect( result.matches ).toEqual( [] );
	} );

	it( 'closes once a trailing space follows a full command', () => {
		const result = getSlashCommandMatches( '/annotate ', null );
		expect( result.open ).toBe( false );
		expect( result.matches ).toEqual( [] );
	} );

	it( 'stays closed while a preview prompt is active', () => {
		const result = getSlashCommandMatches( '/', 'preview in progress' );
		expect( result.open ).toBe( false );
		expect( result.matches ).toEqual( [] );
	} );

	it( 'closes when no command matches the prefix', () => {
		const result = getSlashCommandMatches( '/zzz', null );
		expect( result.open ).toBe( false );
		expect( result.matches ).toEqual( [] );
	} );
} );
