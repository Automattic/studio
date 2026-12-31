import { fireEvent, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { createFakeConnector } from '@/test/fake-connector';
import { renderApp } from '@/test/render';

const openSettings = async ( experimentalFeatures: {
	multiplayer?: boolean;
	voiceInput?: boolean;
} ) => {
	const connector = createFakeConnector( { preferences: { experimentalFeatures } } );
	renderApp( { connector, path: '/?settings=general' } );
	await screen.findByRole( 'group', { name: 'Interface' } );
	return connector;
};

it( 'turns on an experimental feature', async () => {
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

it( 'has no Experimental group when the host has no experimental features to list there', async () => {
	await openSettings( { voiceInput: false } );
	expect( screen.queryByRole( 'group', { name: 'Experimental' } ) ).not.toBeInTheDocument();
} );
