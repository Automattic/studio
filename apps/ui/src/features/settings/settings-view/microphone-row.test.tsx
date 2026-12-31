import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createFakeConnector } from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import type { UserPreferences } from '@/data/core';

const BUILT_IN = 'MacBook Pro Microphone (Built-in)';
const DISPLAY = 'Studio Display Microphone (05ac:1114)';

const input = ( deviceId: string, label: string ) => ( { kind: 'audioinput', deviceId, label } );
const connected = [
	input( 'default', `Default - ${ BUILT_IN }` ),
	input( 'built-in-id', BUILT_IN ),
	input( 'display-id', DISPLAY ),
];

let devices = connected;
const getUserMedia = vi.fn();

beforeEach( () => {
	devices = connected;
	getUserMedia.mockReset();
	vi.stubGlobal( 'MediaRecorder', class {} );
	vi.stubGlobal( 'OfflineAudioContext', class {} );
	Object.defineProperty( navigator, 'mediaDevices', {
		configurable: true,
		value: Object.assign( new EventTarget(), {
			getUserMedia,
			enumerateDevices: async () => devices,
		} ),
	} );
} );

afterEach( () => {
	vi.unstubAllGlobals();
	Reflect.deleteProperty( navigator, 'mediaDevices' );
} );

async function openSettings( preferences: Partial< UserPreferences > = {} ) {
	const connector = createFakeConnector( {
		preferences: { voiceInput: true, experimentalFeatures: { voiceInput: true }, ...preferences },
	} );
	renderApp( { connector, path: '/?settings=general' } );
	await screen.findByRole( 'switch', { name: 'Voice input' } );
	return connector;
}

const picker = () => screen.findByRole( 'combobox', { name: 'Microphone' } );

it( 'saves the chosen microphone, and the system default again', async () => {
	const user = userEvent.setup();
	const connector = await openSettings();
	const saved = async () => ( await connector.getUserPreferences() ).microphone;
	await waitFor( async () =>
		expect( await picker() ).toHaveTextContent( 'System default (MacBook Pro Microphone)' )
	);

	await user.click( await picker() );
	const list = await screen.findByRole( 'listbox' );
	expect( within( list ).getAllByRole( 'option' ) ).toHaveLength( 3 );
	await user.click( within( list ).getByRole( 'option', { name: 'Studio Display Microphone' } ) );
	await waitFor( async () => expect( await saved() ).toBe( DISPLAY ) );

	await user.click( await picker() );
	await user.click( await screen.findByRole( 'option', { name: /^System default/ } ) );
	await waitFor( async () => expect( await saved() ).toBeNull() );
} );

it( 'keeps an unplugged microphone chosen, and notices when it is back', async () => {
	devices = connected.slice( 0, 2 );
	await openSettings( { microphone: DISPLAY } );
	await waitFor( async () =>
		expect( await picker() ).toHaveTextContent( 'Studio Display Microphone (not connected)' )
	);
	devices = connected;
	navigator.mediaDevices.dispatchEvent( new Event( 'devicechange' ) );
	await waitFor( async () => expect( await picker() ).not.toHaveTextContent( 'not connected' ) );
} );

it( 'shows full names for two microphones that would read the same', async () => {
	const second = 'Studio Display Microphone (05ac:1115)';
	devices = [ ...connected, input( 'second-id', second ) ];
	const user = userEvent.setup();
	await openSettings();
	await user.click( await picker() );
	expect( await screen.findByRole( 'option', { name: DISPLAY } ) ).toBeInTheDocument();
	expect( screen.getByRole( 'option', { name: second } ) ).toBeInTheDocument();
	expect( screen.getByRole( 'option', { name: 'MacBook Pro Microphone' } ) ).toBeInTheDocument();
} );

it( 'asks for the microphone where the browser hides the names', async () => {
	devices = [ input( '', '' ) ];
	const stop = vi.fn();
	getUserMedia.mockImplementation( async () => {
		devices = connected;
		return { getTracks: () => [ { stop } ] };
	} );
	await openSettings();
	fireEvent.click( await screen.findByRole( 'button', { name: 'Allow microphone' } ) );
	expect( await picker() ).toBeInTheDocument();
	expect( stop ).toHaveBeenCalled();
} );

it( 'has no microphone setting while voice input is off', async () => {
	await openSettings( { voiceInput: false, experimentalFeatures: { voiceInput: false } } );
	expect( screen.queryByText( 'Microphone' ) ).not.toBeInTheDocument();
	expect( screen.queryByText( 'Speech model' ) ).not.toBeInTheDocument();
} );
