import { toBase64 } from '@studio/agent/browser';
import { SIGN_IN_KEY } from './auth';
import { service, ServiceError } from './service';
import { readSettings } from './settings';
import { DEVICE_KEY } from './ssh';
import { kvClear } from './store';
import { TRACKED_SIGN_IN_KEY } from './tracks';

// Everything the service keeps for the user, for their export and deletion requests. Their sites
// are WordPress.com's, and stay as they are.

interface ExportedChat {
	id: string;
	entries: unknown[];
}

interface ExportedImage {
	hash: string;
	size: number;
	complete: boolean;
}

interface ExportPage {
	chats: ExportedChat[];
	next: string | null;
	settings?: Record< string, unknown >;
	images?: ExportedImage[];
}

const IMAGES_AT_ONCE = 6;

async function withBytes( image: ExportedImage ) {
	if ( ! image.complete ) {
		return image;
	}
	try {
		const bytes = await service< Uint8Array >( 'GET', `/api/blobs/${ image.hash }` );
		return { ...image, data: toBase64( bytes ) };
	} catch ( error ) {
		// The service drops an image whose bytes went bad.
		if ( error instanceof ServiceError && error.status === 404 ) {
			return image;
		}
		throw error;
	}
}

// The service's export as one JSON file, with each whole image's bytes as base64 next to its hash.
// The file is put together from pieces, as its images can outgrow the longest string a browser makes.
export async function exportAccountData(): Promise< Blob > {
	const {
		chats,
		next,
		settings,
		images = [],
	} = await service< ExportPage >( 'GET', '/api/account' );
	for ( let after = next; after;  ) {
		const page = await service< ExportPage >( 'GET', `/api/account?after=${ after }` );
		for ( const chat of page.chats ) {
			const last = chats.at( -1 );
			// A long chat goes on from one page to the next.
			if ( last?.id === chat.id ) {
				last.entries.push( ...chat.entries );
			} else {
				chats.push( chat );
			}
		}
		after = page.next;
	}
	const pieces: BlobPart[] = [ `{\n"settings": ${ JSON.stringify( settings ) },\n"chats": [\n` ];
	chats.forEach( ( chat, index ) =>
		pieces.push( ( index ? ',\n' : '' ) + JSON.stringify( chat ) )
	);
	pieces.push( '\n],\n"images": [\n' );
	for ( let start = 0; start < images.length; start += IMAGES_AT_ONCE ) {
		const group = await Promise.all(
			images.slice( start, start + IMAGES_AT_ONCE ).map( withBytes )
		);
		group.forEach( ( image, index ) =>
			pieces.push( new Blob( [ start + index ? ',\n' : '', JSON.stringify( image ) ] ) )
		);
	}
	pieces.push( '\n]\n}\n' );
	return new Blob( pieces, { type: 'application/json' } );
}

// Deletes it all on the service, then this browser's copy. This browser's SSH key stays: it isn't
// the user's data, and WordPress.com removes it from their sites two hours after its last use.
export async function deleteAccountData(): Promise< void > {
	let complete = false;
	while ( ! complete ) {
		// The service deletes for a few seconds a request.
		( { complete } = await service< { complete: boolean } >( 'DELETE', '/api/account' ) );
	}
	await kvClear( [ DEVICE_KEY ] );
	await readSettings( { fresh: true } );
}

// Removes what the page itself stored, such as unsent messages, and keeps the user signed in.
export function forgetBrowserData(): void {
	for ( const key of Object.keys( localStorage ) ) {
		if ( key !== SIGN_IN_KEY && key !== TRACKED_SIGN_IN_KEY ) {
			localStorage.removeItem( key );
		}
	}
	sessionStorage.clear();
}
