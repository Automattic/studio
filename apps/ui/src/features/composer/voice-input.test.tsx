import { VOICE_INPUT_SAMPLE_RATE } from '@studio/common/lib/voice-input-format';
import { DEFAULT_PROVIDER_ID, getDefaultAiModel } from '@studio/providers';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getVisibleToasts } from '@/data/app-messages';
import { Composer } from '@/features/composer';
import { composerText, setComposerText } from '@/test/composer-input';
import { createFakeConnector } from '@/test/fake-connector';
import { renderWithProviders } from '@/test/render';
import { clearComposerDrafts } from './draft-store';

// One second of sound, as the browser would decode the recording.
const RECORDED_SAMPLES = VOICE_INPUT_SAMPLE_RATE;

let recordedLevel = 0.25;

class FakeMediaRecorder extends EventTarget {
	state = 'inactive';
	start() {
		this.state = 'recording';
	}
	stop() {
		this.state = 'inactive';
		this.dispatchEvent(
			Object.assign( new Event( 'dataavailable' ), { data: new Blob( [ 'recorded sound' ] ) } )
		);
		this.dispatchEvent( new Event( 'stop' ) );
	}
}

class FakeOfflineAudioContext {
	async decodeAudioData() {
		return {
			length: RECORDED_SAMPLES,
			numberOfChannels: 1,
			getChannelData: () => new Float32Array( RECORDED_SAMPLES ).fill( recordedLevel ),
		};
	}
}

class FakeAudioContext {
	createAnalyser() {
		return {
			fftSize: 0,
			getFloatTimeDomainData: ( samples: Float32Array ) => samples.fill( recordedLevel ),
		};
	}
	createMediaStreamSource() {
		return { connect: () => {} };
	}
	async resume() {}
	async close() {}
}

const BUILT_IN = 'MacBook Pro Microphone (Built-in)';
const DISPLAY = 'Studio Display Microphone (05ac:1114)';

const input = ( deviceId: string, label: string ) => ( { kind: 'audioinput', deviceId, label } );
const connected = [
	input( 'default', `Default - ${ BUILT_IN }` ),
	input( 'built-in-id', BUILT_IN ),
	input( 'display-id', DISPLAY ),
];

const enumerateDevices = vi.fn();
const stopTrack = vi.fn();
const getUserMedia = vi.fn();

beforeEach( () => {
	recordedLevel = 0.25;
	clearComposerDrafts();
	stopTrack.mockReset();
	enumerateDevices.mockReset().mockResolvedValue( connected );
	const track = { stop: stopTrack, label: `Default - ${ BUILT_IN }` };
	getUserMedia
		.mockReset()
		.mockResolvedValue( { getTracks: () => [ track ], getAudioTracks: () => [ track ] } );
	vi.stubGlobal( 'MediaRecorder', FakeMediaRecorder );
	vi.stubGlobal( 'OfflineAudioContext', FakeOfflineAudioContext );
	vi.stubGlobal( 'AudioContext', FakeAudioContext );
	Object.defineProperty( navigator, 'mediaDevices', {
		configurable: true,
		value: { getUserMedia, enumerateDevices },
	} );
} );

afterEach( () => {
	vi.unstubAllGlobals();
	Reflect.deleteProperty( navigator, 'mediaDevices' );
} );

async function setup( connector: ReturnType< typeof createFakeConnector > ) {
	renderWithProviders(
		<Composer
			busy={ false }
			model={ getDefaultAiModel( DEFAULT_PROVIDER_ID ) }
			sessionId="voice"
			onInterrupt={ async () => {} }
			onSend={ async () => {} }
			entries={ [] }
		/>,
		{ connector }
	);
	const input = await screen.findByRole( 'combobox' );
	await screen.findByRole( 'button', { name: 'Model' } );
	return input;
}

const withVoiceInput = ( overrides: Parameters< typeof createFakeConnector >[ 1 ] = {} ) =>
	createFakeConnector( { preferences: { voiceInput: true, locale: 'fr' } }, overrides );

it( 'offers no dictation while voice input is off', async () => {
	await setup( createFakeConnector() );
	expect( screen.queryByRole( 'button', { name: 'Dictate' } ) ).not.toBeInTheDocument();
} );

it( 'offers no dictation where the host has no speech model', async () => {
	await setup( withVoiceInput( { transcribeVoiceInput: undefined } ) );
	expect( screen.queryByRole( 'button', { name: 'Dictate' } ) ).not.toBeInTheDocument();
} );

it( 'writes what was said after the text in the composer', async () => {
	const connector = withVoiceInput( { transcribeVoiceInput: async () => 'add a contact page' } );
	const input = await setup( connector );
	setComposerText( input, 'Please' );

	const dictate = await screen.findByRole( 'button', { name: 'Dictate' } );
	expect( dictate ).toHaveAttribute( 'aria-pressed', 'false' );
	fireEvent.click( dictate );
	await waitFor( () => expect( dictate ).toHaveAttribute( 'aria-pressed', 'true' ) );
	expect( getUserMedia ).toHaveBeenCalledWith( { audio: { channelCount: 1 } } );

	fireEvent.click( dictate );
	await waitFor( () => expect( composerText( input ) ).toBe( 'Please add a contact page' ) );
	expect( dictate ).toHaveAttribute( 'aria-pressed', 'false' );
	expect( stopTrack ).toHaveBeenCalled();

	const [ samples, language ] = vi.mocked( connector.transcribeVoiceInput! ).mock.calls[ 0 ];
	expect( samples ).toHaveLength( RECORDED_SAMPLES );
	expect( samples[ 0 ] ).toBe( 0.25 );
	expect( language ).toBe( 'fr' );
} );

function withMissingModel() {
	let model: 'missing' | 'ready' = 'missing';
	return withVoiceInput( {
		getVoiceInputStatus: async () =>
			model === 'missing' ? { model, totalBytes: 84_962_880 } : { model },
		prepareVoiceInput: async () => {
			model = 'ready';
		},
		transcribeVoiceInput: async () => 'hello',
	} );
}

it( 'asks before it downloads the speech model, then records', async () => {
	const connector = withMissingModel();
	const input = await setup( connector );

	const dictate = await screen.findByRole( 'button', { name: 'Dictate' } );
	fireEvent.click( dictate );

	const dialog = await screen.findByRole( 'dialog', { name: 'Download the speech model?' } );
	expect( dialog ).toHaveTextContent( 'a one-time download of 85 MB' );
	expect( connector.prepareVoiceInput ).not.toHaveBeenCalled();
	expect( getUserMedia ).not.toHaveBeenCalled();

	fireEvent.click( screen.getByRole( 'button', { name: 'Download' } ) );
	await waitFor( () => expect( dictate ).toHaveAttribute( 'aria-pressed', 'true' ) );
	expect( connector.prepareVoiceInput ).toHaveBeenCalledTimes( 1 );
	await waitFor( () =>
		expect(
			screen.queryByRole( 'dialog', { name: 'Download the speech model?' } )
		).not.toBeInTheDocument()
	);

	fireEvent.click( dictate );
	await waitFor( () => expect( composerText( input ) ).toBe( 'hello' ) );
	expect( getVisibleToasts().map( ( toast ) => toast.title ) ).not.toContain(
		'Downloading the speech model'
	);
} );

it( 'downloads nothing and records nothing when the download is refused', async () => {
	const connector = withMissingModel();
	await setup( connector );

	const dictate = await screen.findByRole( 'button', { name: 'Dictate' } );
	fireEvent.click( dictate );
	await screen.findByRole( 'dialog', { name: 'Download the speech model?' } );
	fireEvent.click( screen.getByRole( 'button', { name: 'Cancel' } ) );

	await waitFor( () =>
		expect(
			screen.queryByRole( 'dialog', { name: 'Download the speech model?' } )
		).not.toBeInTheDocument()
	);
	expect( connector.prepareVoiceInput ).not.toHaveBeenCalled();
	expect( getUserMedia ).not.toHaveBeenCalled();
	expect( dictate ).toBeEnabled();
	expect( dictate ).toHaveAttribute( 'aria-pressed', 'false' );

	// The next press asks again.
	fireEvent.click( dictate );
	await screen.findByRole( 'dialog', { name: 'Download the speech model?' } );
} );

it( 'says so when the built-in model does not know the language, and records nothing', async () => {
	const connector = withVoiceInput( {
		getVoiceInputStatus: async () => ( { model: 'unavailable' } ),
	} );
	await setup( connector );
	const dictate = await screen.findByRole( 'button', { name: 'Dictate' } );
	fireEvent.click( dictate );
	await waitFor( () =>
		expect( getVisibleToasts().map( ( toast ) => toast.title ) ).toContain(
			'The built-in speech model can’t write your language'
		)
	);
	expect( getUserMedia ).not.toHaveBeenCalled();
	expect( dictate ).toBeEnabled();
} );

it( 'says so when the microphone is refused', async () => {
	getUserMedia.mockRejectedValue( new DOMException( 'Permission denied', 'NotAllowedError' ) );
	const connector = withVoiceInput();
	const input = await setup( connector );

	const dictate = await screen.findByRole( 'button', { name: 'Dictate' } );
	fireEvent.click( dictate );

	await waitFor( () =>
		expect( getVisibleToasts().map( ( toast ) => toast.title ) ).toContain(
			'Allow microphone access to dictate'
		)
	);
	expect( dictate ).toBeEnabled();
	expect( connector.transcribeVoiceInput ).not.toHaveBeenCalled();
	expect( composerText( input ) ).toBe( '' );
} );

it( 'keeps the text when the recording can not be transcribed', async () => {
	vi.spyOn( console, 'error' ).mockImplementation( () => {} );
	const connector = withVoiceInput( {
		transcribeVoiceInput: async () => {
			throw new Error( 'engine failed' );
		},
	} );
	const input = await setup( connector );
	setComposerText( input, 'Draft' );

	const dictate = await screen.findByRole( 'button', { name: 'Dictate' } );
	fireEvent.click( dictate );
	await waitFor( () => expect( dictate ).toHaveAttribute( 'aria-pressed', 'true' ) );
	fireEvent.click( dictate );

	await waitFor( () =>
		expect( getVisibleToasts().map( ( toast ) => toast.title ) ).toContain(
			'Couldn’t transcribe the recording'
		)
	);
	expect( composerText( input ) ).toBe( 'Draft' );
	await waitFor( () => expect( dictate ).toBeEnabled() );
} );

it( 'sends no silent recording to the speech model', async () => {
	recordedLevel = 0;
	const connector = withVoiceInput();
	const input = await setup( connector );

	const dictate = await screen.findByRole( 'button', { name: 'Dictate' } );
	fireEvent.click( dictate );
	await waitFor( () => expect( dictate ).toHaveAttribute( 'aria-pressed', 'true' ) );
	fireEvent.click( dictate );

	await waitFor( () =>
		expect( getVisibleToasts().map( ( toast ) => toast.title ) ).toContain(
			'No sound from MacBook Pro Microphone'
		)
	);
	expect( connector.transcribeVoiceInput ).not.toHaveBeenCalled();
	expect( composerText( input ) ).toBe( '' );
} );

it( 'records the microphone chosen in Settings', async () => {
	await setup( createFakeConnector( { preferences: { voiceInput: true, microphone: DISPLAY } } ) );
	const dictate = await screen.findByRole( 'button', { name: 'Dictate' } );
	fireEvent.click( dictate );
	await waitFor( () => expect( dictate ).toHaveAttribute( 'aria-pressed', 'true' ) );
	expect( getUserMedia.mock.calls ).toEqual( [
		[ { audio: { channelCount: 1, deviceId: { exact: 'display-id' } } } ],
	] );
} );

it( 'finds the chosen microphone when the browser names them only after the first use', async () => {
	enumerateDevices.mockResolvedValueOnce( [ input( '', '' ) ] );
	await setup( createFakeConnector( { preferences: { voiceInput: true, microphone: DISPLAY } } ) );
	const dictate = await screen.findByRole( 'button', { name: 'Dictate' } );
	fireEvent.click( dictate );
	await waitFor( () => expect( dictate ).toHaveAttribute( 'aria-pressed', 'true' ) );
	expect( stopTrack ).toHaveBeenCalledTimes( 1 );
	expect( getUserMedia ).toHaveBeenLastCalledWith( {
		audio: { channelCount: 1, deviceId: { exact: 'display-id' } },
	} );
} );

it( 'records the default microphone while the chosen one is unplugged', async () => {
	enumerateDevices.mockResolvedValue( connected.slice( 0, 2 ) );
	await setup( createFakeConnector( { preferences: { voiceInput: true, microphone: DISPLAY } } ) );
	const dictate = await screen.findByRole( 'button', { name: 'Dictate' } );
	fireEvent.click( dictate );
	await waitFor( () => expect( dictate ).toHaveAttribute( 'aria-pressed', 'true' ) );
	expect( getUserMedia.mock.calls ).toEqual( [ [ { audio: { channelCount: 1 } } ] ] );
} );
