import 'react-native-url-polyfill/auto';
import { randomUUID } from 'expo-crypto';

// What the code shared with Studio expects of its host, and React Native's engine lacks.
const host = globalThis as unknown as { crypto?: { randomUUID?: () => string } };
host.crypto ??= {};
host.crypto.randomUUID ??= randomUUID;

AbortSignal.timeout ??= ( ms: number ) => {
	const controller = new AbortController();
	setTimeout( () => controller.abort( new Error( 'The site took too long to answer.' ) ), ms );
	return controller.signal;
};
AbortSignal.prototype.throwIfAborted ??= function ( this: AbortSignal ) {
	if ( this.aborted ) throw this.reason ?? new Error( 'The request was canceled.' );
};
