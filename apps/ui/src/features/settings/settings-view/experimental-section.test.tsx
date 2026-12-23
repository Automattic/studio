import { EXPERIMENTAL_FEATURES } from '@studio/common/lib/experimental-features-list';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { createFakeConnector } from '@/test/fake-connector';
import { renderApp } from '@/test/render';

const { stage } = EXPERIMENTAL_FEATURES.multiplayer;

afterEach( () => {
	EXPERIMENTAL_FEATURES.multiplayer.stage = stage;
} );

const openSettings = async ( experimentalFeatures: { multiplayer?: boolean } ) => {
	const connector = createFakeConnector( { preferences: { experimentalFeatures } } );
	renderApp( { connector, path: '/?settings=general' } );
	await screen.findByRole( 'group', { name: 'Interface' } );
	return connector;
};

it( 'turns on a feature that is ready to try', async () => {
	EXPERIMENTAL_FEATURES.multiplayer.stage = 'ready-to-try';
	const connector = await openSettings( { multiplayer: false } );
	const toggle = screen.getByRole( 'switch', { name: 'Multiplayer mode' } );
	expect( toggle ).not.toBeChecked();
	fireEvent.click( toggle );
	await waitFor( () => expect( toggle ).toBeChecked() );
	await waitFor( async () =>
		expect( ( await connector.getUserPreferences() ).experimentalFeatures ).toEqual( {
			multiplayer: true,
		} )
	);
} );

it( 'has no Experimental group while nothing is ready to try', async () => {
	await openSettings( {} );
	expect( screen.queryByRole( 'group', { name: 'Experimental' } ) ).not.toBeInTheDocument();
} );
