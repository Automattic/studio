import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { beforeEach, expect, it, onTestFinished, vi } from 'vitest';
import { recordLiveTracksEvent } from './tracks';
import {
	keepSiteInSidebar,
	readAgentSettings,
	readPreferences,
	readSidebarSites,
	readSkillInstructions,
	readSkills,
	removeSkill,
	saveAgentInstructions,
	saveSkill,
	setAgentInstructionsEnabled,
	setSkillEnabled,
	updatePreferences,
} from './user-settings';

// The service's settings, which another browser or the app's other JavaScript context also changes.
let stored: Record< string, unknown >;

// As much of IndexedDB as the key-value store uses.
function memoryIndexedDb() {
	const values = new Map< string, unknown >();
	const request = ( result?: unknown ) => {
		const pending = { result } as { result: unknown; onsuccess?: () => void };
		queueMicrotask( () => pending.onsuccess?.() );
		return pending;
	};
	const store = {
		get: ( key: string ) => request( values.get( key ) ),
		put: ( value: unknown, key: string ) => request( values.set( key, value ) && undefined ),
	};
	return {
		open: () =>
			request( {
				createObjectStore: () => store,
				transaction: () => ( { objectStore: () => store } ),
			} ),
	};
}

// One for the file: the store opens it once.
const indexedDb = memoryIndexedDb();

beforeEach( async () => {
	stored = {};
	vi.stubGlobal( '__STUDIO_VERSION__', '2.7.1' );
	vi.stubGlobal( 'indexedDB', indexedDb );
	vi.stubGlobal(
		'fetch',
		vi.fn( async ( _path: string, { method, body }: RequestInit ) => {
			if ( method === 'PATCH' ) {
				for ( const [ name, value ] of Object.entries( JSON.parse( String( body ) ) ) ) {
					if ( value === null ) delete stored[ name ];
					else stored[ name ] = value;
				}
			}
			return Response.json( { settings: stored } );
		} )
	);
	// Starts each test from what the service has.
	await readAgentSettings();
} );

const draft = ( name: string, instructions = 'Write the post.' ) => ( {
	name,
	description: 'For lookbook posts',
	instructions,
} );

it( 'gives the agent the instructions of a skill as the app saved them', async () => {
	expect( await saveSkill( null, draft( 'Lookbook post' ) ) ).toBe( 'lookbook-post' );
	expect( await readSkillInstructions( 'lookbook-post' ) ).toBe( 'Write the post.' );
	expect( ( await readAgentSettings() ).skills ).toEqual( [
		{ name: 'lookbook-post', description: 'For lookbook posts', enabled: true },
	] );
} );

it( 'renames a skill with its instructions, and refuses a name another skill has', async () => {
	await saveSkill( null, draft( 'first' ) );
	await saveSkill( null, draft( 'second' ) );
	await setSkillEnabled( 'first', false );
	await expect( saveSkill( 'first', draft( 'second' ) ) ).rejects.toThrow( 'already exists' );
	await saveSkill( 'first', draft( 'third', 'New steps.' ) );
	expect( await readSkills() ).toEqual( [
		expect.objectContaining( { name: 'second' } ),
		{ name: 'third', description: 'For lookbook posts', enabled: false },
	] );
	expect( await readSkillInstructions( 'first' ) ).toBeUndefined();
	expect( await readSkillInstructions( 'third' ) ).toBe( 'New steps.' );
	expect( ( await readAgentSettings() ).skills.map( ( skill ) => skill.name ) ).toEqual( [
		'second',
	] );
	await removeSkill( 'second' );
	expect( stored ).not.toHaveProperty( 'skill:second' );
} );

it( 'starts a turn from what the service has now, not from what this context last read', async () => {
	await saveAgentInstructions( 'Use British spelling.' );
	expect( ( await readAgentSettings() ).instructions ).toBe( 'Use British spelling.' );
	stored[ 'agent-instructions' ] = 'Use American spelling.';
	stored.preferences = { agentAutoMode: true };
	expect( await readAgentSettings() ).toMatchObject( {
		instructions: 'Use American spelling.',
		autoMode: true,
	} );
	await setAgentInstructionsEnabled( false );
	expect( ( await readAgentSettings() ).instructions ).toBeUndefined();
} );

it( 'keeps a site in the sidebar once, and lets it go', async () => {
	await keepSiteInSidebar( 7, true );
	await keepSiteInSidebar( 7, true );
	await keepSiteInSidebar( 9, true );
	expect( await readSidebarSites() ).toEqual( [ 7, 9 ] );
	await keepSiteInSidebar( 7, false );
	expect( await readSidebarSites() ).toEqual( [ 9 ] );
} );

it( 'preserves another browser’s sidebar names when renaming or clearing a site', async () => {
	const defaults = { sidebarSections: [], sidebarSiteNames: {} };
	stored[ 'sidebar-site-name:wpcom:8' ] = 'Other';
	await updatePreferences( defaults, {
		sidebarSiteNameChange: { siteId: 'wpcom:7', name: 'Draft' },
	} );
	await readAgentSettings();
	expect( ( await readPreferences( defaults ) ).sidebarSiteNames ).toEqual( {
		'wpcom:7': 'Draft',
		'wpcom:8': 'Other',
	} );
	await updatePreferences( defaults, { sidebarSiteNameChange: { siteId: 'wpcom:7', name: null } } );
	await readAgentSettings();
	expect( ( await readPreferences( defaults ) ).sidebarSiteNames ).toEqual( {
		'wpcom:8': 'Other',
	} );
} );

it( 'changes preferences by name, back to the default with null, and applies pin edits', async () => {
	const defaults = { colorScheme: 'system', pinnedModels: [] as string[], sidebarSections: [] };
	await updatePreferences( defaults, { colorScheme: 'dark', sidebarPinToAdd: 'site:1' } );
	await updatePreferences( defaults, { sidebarPinToAdd: 'site:1' } );
	expect( await readPreferences( defaults ) ).toMatchObject( {
		colorScheme: 'dark',
		sidebarPins: [ 'site:1' ],
		sidebarSections: [],
	} );
	await updatePreferences( defaults, {
		colorScheme: null,
		pinnedEffortChange: { key: 'wpcom:fast', level: 'high' },
	} );
	expect( await readPreferences( defaults ) ).toMatchObject( {
		colorScheme: 'system',
		pinnedModelEfforts: { 'wpcom:fast': 'high' },
	} );
	await updatePreferences( defaults, { pinnedEffortChange: { key: 'wpcom:fast', level: null } } );
	expect( await readPreferences( defaults ) ).toHaveProperty( 'pinnedModelEfforts', {} );
} );

it( 'records usage statistics until the user turns them off, and ignores a stored default', async () => {
	vi.stubEnv( 'PROD', true );
	onTestFinished( () => void vi.unstubAllEnvs() );
	const defaults = { analyticsEnabled: true };
	const user = { id: 42, email: 'someone@example.com' };
	const pixels = () =>
		vi
			.mocked( fetch )
			.mock.calls.map( ( [ url ] ) => String( url ) )
			.filter( ( url ) => url.startsWith( 'https://pixel.wp.com/' ) );

	// A default the app saved with other preferences before the setting was shown.
	stored.preferences = { analyticsEnabled: false };
	await readAgentSettings();
	expect( await readPreferences( defaults ) ).toHaveProperty( 'analyticsEnabled', true );
	await recordLiveTracksEvent( user, TRACKS_EVENTS.APP_LAUNCH );
	const [ pixel ] = pixels();
	expect( Object.fromEntries( new URL( pixel ).searchParams ) ).toMatchObject( {
		_en: 'studio_app_launch',
		_ut: 'wpcom:user_id',
		_ui: '42',
		channel: 'studio-cloud',
	} );

	// Turned off in another tab, which this context hasn't read again.
	vi.resetModules();
	const otherTab = await import( './user-settings' );
	await otherTab.updatePreferences( defaults, { analyticsEnabled: false } );
	expect( await otherTab.readPreferences( defaults ) ).toHaveProperty( 'analyticsEnabled', false );
	await recordLiveTracksEvent( user, TRACKS_EVENTS.APP_LAUNCH );
	expect( pixels() ).toHaveLength( 1 );
} );
