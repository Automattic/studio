import { describe, expect, it } from 'vitest';
import { getSections } from './settings-sections';

describe( 'getSections', () => {
	it( 'lists only the experimental features the host offers', () => {
		const ids = getSections( 'studio', { experimentalFeatures: { reprintPull: false } } )
			.flatMap( ( section ) => section.settings )
			.map( ( entry ) => entry.id );
		expect( ids ).toContain( 'experimental-reprintPull' );
		expect( ids ).not.toContain( 'experimental-multiplayer' );
	} );

	it( 'has a Voice section where the host offers voice input, with its settings while it is on', () => {
		const voice = ( experimentalFeatures: { voiceInput?: boolean } ) =>
			getSections( 'studio', { experimentalFeatures } )
				.find( ( section ) => section.id === 'voice' )
				?.settings.map( ( entry ) => entry.id );
		expect( voice( {} ) ).toBeUndefined();
		expect( voice( { voiceInput: false } ) ).toEqual( [ 'experimental-voiceInput' ] );
		expect( voice( { voiceInput: true } ) ).toEqual( [
			'experimental-voiceInput',
			'microphone',
			'speech-model',
		] );
	} );

	it( 'leaves out the MCP section away from the computer the sites run on', () => {
		const ids = ( localMachine: boolean ) =>
			getSections( 'studio', { localMachine } ).map( ( section ) => section.id );
		expect( ids( true ) ).toContain( 'mcp' );
		expect( ids( false ) ).not.toContain( 'mcp' );
		expect( ids( false ) ).toContain( 'skills' );
	} );

	it( 'leaves out Skills where the host keeps no skills for all sites', () => {
		const ids = ( globalSkills: boolean ) =>
			getSections( 'studio', { globalSkills } ).map( ( section ) => section.id );
		expect( ids( true ) ).toContain( 'skills' );
		expect( ids( false ) ).not.toContain( 'skills' );
		expect(
			getSections( 'site', { globalSkills: false } ).map( ( section ) => section.id )
		).toContain( 'site-skills' );
	} );

	it( 'leaves out hosting, previews and other providers where the host has no local sites', () => {
		const sections = ( localMachine: boolean ) => getSections( 'studio', { localMachine } );
		const ids = ( localMachine: boolean ) =>
			sections( localMachine ).map( ( section ) => section.id );
		const models = ( localMachine: boolean ) =>
			sections( localMachine )
				.find( ( section ) => section.id === 'providers' )!
				.settings.map( ( entry ) => entry.id );
		expect( ids( true ) ).toEqual( expect.arrayContaining( [ 'hosting', 'sharing' ] ) );
		expect( ids( false ) ).not.toEqual( expect.arrayContaining( [ 'hosting' ] ) );
		expect( ids( false ) ).not.toContain( 'sharing' );
		expect( ids( false ) ).toEqual( expect.arrayContaining( [ 'providers', 'usage', 'skills' ] ) );
		expect( models( true ) ).toContain( 'anthropic-provider' );
		expect( models( false ).filter( ( id ) => id?.endsWith( '-provider' ) ) ).toEqual( [] );
	} );

	it( 'leaves out the local app settings away from the computer the sites run on', () => {
		const localApps = [ 'code-editor', 'browser', 'terminal', 'default-directory' ];
		const settingIds = ( localMachine: boolean ) =>
			getSections( 'studio', { localMachine } )
				.flatMap( ( section ) => section.settings )
				.map( ( setting ) => setting.id );
		expect( settingIds( true ) ).toEqual( expect.arrayContaining( localApps ) );
		expect( settingIds( false ).filter( ( id ) => localApps.includes( id ?? '' ) ) ).toEqual( [] );
		expect( settingIds( false ) ).toContain( 'usage-statistics' );
	} );

	it( 'leaves out hosting providers whose sites only the user’s computer connects', () => {
		const settingIds = ( loopbackSignIn: boolean ) =>
			getSections( 'studio', { loopbackSignIn } )
				.flatMap( ( section ) => section.settings )
				.map( ( setting ) => setting.id );
		expect( settingIds( true ) ).toContain( 'ssh-provider' );
		expect( settingIds( false ) ).not.toContain( 'ssh-provider' );
		expect( settingIds( false ) ).toContain( 'spacefast-provider' );
	} );
} );
