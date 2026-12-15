import { afterEach, describe, expect, it } from 'vitest';
import { consumeSiteSetupLink, pendingSitePromptSlot } from './pending-site-prompt';

describe( 'web setup links', () => {
	afterEach( () => {
		const pending = pendingSitePromptSlot.getSnapshot();
		if ( pending ) pendingSitePromptSlot.clear( pending );
		window.history.replaceState( null, '', '/' );
	} );
	it( 'consumes an editable setup once and removes the draft from browser history', () => {
		window.history.replaceState(
			null,
			'',
			'/sites?addSite=create&name=Caf%C3%A9&prompt=Use+A%26B%0A%23design'
		);
		consumeSiteSetupLink();
		const setup = pendingSitePromptSlot.getSnapshot();
		expect( setup ).toEqual( { name: 'Café', prompt: 'Use A&B\n#design' } );
		expect( window.location.search ).toBe( '?addSite=create' );
		pendingSitePromptSlot.clear( setup! );
		consumeSiteSetupLink();
		expect( pendingSitePromptSlot.getSnapshot() ).toBeNull();
	} );
	it.each( [
		'/sites?addSite=create',
		'/sites?addSite=connect&prompt=test',
		'/sites?addSite=create&prompt=a&prompt=b',
		'/sites?addSite=create&prompt=+',
		'/sites?addSite=create&prompt=' + 'a'.repeat( 4001 ),
		'/sessions/foo?prompt=abc',
	] )( 'ignores unrelated or invalid drafts %#', ( path ) => {
		window.history.replaceState( null, '', path );
		consumeSiteSetupLink();
		expect( pendingSitePromptSlot.getSnapshot() ).toBeNull();
	} );
} );
