export interface Microphones {
	names: string[];
	/** The one the system uses, where the browser says. */
	defaultName?: string;
	/** The browser gives no names until the person allows the microphone. */
	hidden: boolean;
}

// Chromium lists the system's choices a second time under these ids, named "Default - <name>".
const SYSTEM_CHOICE_IDS = [ 'default', 'communications' ];

async function getInputs() {
	const devices = await navigator.mediaDevices.enumerateDevices();
	const inputs = devices.filter( ( { kind } ) => kind === 'audioinput' );
	return {
		microphones: inputs.filter( ( { deviceId } ) => ! SYSTEM_CHOICE_IDS.includes( deviceId ) ),
		systemDefault: inputs.find( ( { deviceId } ) => deviceId === 'default' ),
	};
}

export async function listMicrophones(): Promise< Microphones > {
	const { microphones, systemDefault } = await getInputs();
	const names = [ ...new Set( microphones.map( ( { label } ) => label ).filter( Boolean ) ) ];
	return {
		names,
		defaultName: names.find( ( name ) => systemDefault?.label.endsWith( name ) ),
		hidden: microphones.length > 0 && names.length === 0,
	};
}

const release = ( stream: MediaStream ) => stream.getTracks().forEach( ( track ) => track.stop() );

const open = ( deviceId?: string ) =>
	navigator.mediaDevices.getUserMedia( {
		audio: { channelCount: 1, ...( deviceId && { deviceId: { exact: deviceId } } ) },
	} );

const findMicrophone = async ( name: string ) =>
	( await getInputs() ).microphones.find( ( { label } ) => label === name )?.deviceId;

/** Opens the microphone with this name, or the system's default one when it isn't connected. */
export async function openMicrophone( name?: string | null ): Promise< MediaStream > {
	if ( ! name ) {
		return open();
	}
	const deviceId = await findMicrophone( name );
	if ( deviceId ) {
		return open( deviceId );
	}
	const stream = await open();
	// Names can be hidden until a microphone is open.
	const shownDeviceId = await findMicrophone( name );
	if ( ! shownDeviceId ) {
		return stream;
	}
	release( stream );
	return open( shownDeviceId );
}

/** Asks for the microphone, so the browser gives the names. Rejects when the person refuses. */
export async function allowMicrophone(): Promise< void > {
	release( await open() );
}

/** The name of the microphone a stream records, without the browser's "Default - ". */
export async function getMicrophoneName( label: string ): Promise< string > {
	const { names } = await listMicrophones();
	return names.find( ( name ) => label.endsWith( name ) ) ?? label;
}
