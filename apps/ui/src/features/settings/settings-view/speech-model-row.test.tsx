import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createFakeConnector } from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import type { SpeechModelId, VoiceInputStatus } from '@studio/common/lib/voice-input-format';

beforeEach( () => {
	vi.stubGlobal( 'MediaRecorder', class {} );
	vi.stubGlobal( 'OfflineAudioContext', class {} );
	Object.defineProperty( navigator, 'mediaDevices', {
		configurable: true,
		value: Object.assign( new EventTarget(), {
			getUserMedia: vi.fn(),
			enumerateDevices: async () => [],
		} ),
	} );
} );

afterEach( () => {
	vi.unstubAllGlobals();
	Reflect.deleteProperty( navigator, 'mediaDevices' );
} );

const picker = () => screen.findByRole( 'combobox', { name: 'Speech model' } );
const dialogName = { name: 'Download the speech model?' };

type Statuses = Partial< Record< SpeechModelId, VoiceInputStatus > >;

async function choose( option: RegExp, statuses: Statuses ) {
	const user = userEvent.setup();
	const connector = createFakeConnector( {
		preferences: { voiceInput: true, experimentalFeatures: { voiceInput: true } },
	} );
	connector.getVoiceInputStatus = vi.fn(
		async ( model: SpeechModelId = 'whisper-base' ): Promise< VoiceInputStatus > =>
			statuses[ model ] ?? { model: 'unavailable' }
	);
	const prepare = vi.fn( async () => {} );
	connector.prepareVoiceInput = prepare;
	renderApp( { connector, path: '/?settings=general' } );
	expect( await picker() ).toHaveTextContent( 'Small' );
	await user.click( await picker() );
	await user.click( await screen.findByRole( 'option', { name: option } ) );
	const saved = async () => ( await connector.getUserPreferences() ).speechModel;
	return { user, prepare, saved };
}

const missing: Statuses = { 'parakeet-v3': { model: 'missing', totalBytes: 485_425_504 } };

it( 'asks before it downloads the chosen model', async () => {
	const { user, prepare, saved } = await choose( /^Large/, missing );
	const dialog = await screen.findByRole( 'dialog', dialogName );
	expect( dialog ).toHaveTextContent( '485 MB' );
	expect( prepare ).not.toHaveBeenCalled();
	expect( await saved() ).not.toBe( 'parakeet-v3' );

	await user.click( screen.getByRole( 'button', { name: 'Download' } ) );
	await waitFor( () => expect( prepare ).toHaveBeenCalledWith( 'parakeet-v3' ) );
	expect( await saved() ).toBe( 'parakeet-v3' );
	await waitFor( async () => expect( await picker() ).toHaveTextContent( 'Large' ) );
} );

it( 'keeps the model when the download is refused', async () => {
	const { user, prepare, saved } = await choose( /^Large/, missing );
	await screen.findByRole( 'dialog', dialogName );
	await user.click( screen.getByRole( 'button', { name: 'Cancel' } ) );
	await waitFor( () =>
		expect( screen.queryByRole( 'dialog', dialogName ) ).not.toBeInTheDocument()
	);
	expect( await picker() ).toHaveTextContent( 'Small' );
	expect( prepare ).not.toHaveBeenCalled();
	expect( await saved() ).not.toBe( 'parakeet-v3' );
} );

it( 'changes to a model the computer has without asking', async () => {
	const { saved } = await choose( /^Large/, {
		'parakeet-v3': { model: 'ready' },
	} );
	await waitFor( async () => expect( await saved() ).toBe( 'parakeet-v3' ) );
	expect( screen.queryByRole( 'dialog', dialogName ) ).not.toBeInTheDocument();
} );

it( 'offers the built-in model only where the host has it', async () => {
	const { saved } = await choose( /^Built-in/, { system: { model: 'ready' } } );
	await waitFor( async () => expect( await saved() ).toBe( 'system' ) );
} );

it( 'leaves out a built-in model the host does not have', async () => {
	await choose( /^Small/, { 'whisper-base': { model: 'ready' } } );
	await userEvent.click( await picker() );
	expect( await screen.findAllByRole( 'option' ) ).toHaveLength( 2 );
	expect( screen.queryByRole( 'option', { name: /^Built-in/ } ) ).not.toBeInTheDocument();
} );
