import type { ComposerAttachment } from '@studio/agent/protocol/composer-attachments';

export interface ComposerDraft {
	reply?: import('@studio/agent/protocol/reply-reference').ReplyReference;
	text: string;
	attachments: ComposerAttachment[];
}

// Drafts are also kept in this browser's storage, so closing the app or the page doesn't lose
// them. Storage is best-effort: it may be full or unavailable.
const STORAGE_PREFIX = 'studio-ui-composer-draft:';
// Saving runs on every keystroke, and a draft can hold images, so storage writes wait for a pause.
const STORAGE_DELAY_MS = 500;

const draftsBySessionId = new Map< string, ComposerDraft >();
const unstored = new Set< string >();
let storeTimer: ReturnType< typeof setTimeout > | undefined;

function readStoredDraft( key: string ): ComposerDraft | undefined {
	try {
		const draft = JSON.parse( window.localStorage.getItem( STORAGE_PREFIX + key ) ?? 'null' );
		if ( typeof draft?.text !== 'string' || ! Array.isArray( draft.attachments ) ) return undefined;
		draftsBySessionId.set( key, draft );
		return draft;
	} catch {
		return undefined;
	}
}

function storeDrafts() {
	clearTimeout( storeTimer );
	storeTimer = undefined;
	for ( const key of unstored ) {
		const draft = draftsBySessionId.get( key );
		if ( ! draft ) continue;
		try {
			window.localStorage.setItem( STORAGE_PREFIX + key, JSON.stringify( draft ) );
		} catch {
			// Too big for the storage left: keep what fits, without the images.
			try {
				window.localStorage.setItem(
					STORAGE_PREFIX + key,
					JSON.stringify( {
						...draft,
						attachments: draft.attachments.filter( ( item ) => item.kind !== 'image' ),
					} )
				);
			} catch {
				// Storage is unavailable.
			}
		}
	}
	unstored.clear();
}

if ( typeof window !== 'undefined' ) {
	window.addEventListener( 'pagehide', storeDrafts );
}

export function getComposerDraft( sessionId: string | undefined ): ComposerDraft {
	return (
		( sessionId
			? draftsBySessionId.get( sessionId ) ?? readStoredDraft( sessionId )
			: undefined ) ?? {
			text: '',
			attachments: [],
		}
	);
}

export function saveComposerDraft( sessionId: string | undefined, draft: ComposerDraft ): void {
	if ( ! sessionId ) {
		return;
	}

	draftsBySessionId.delete( sessionId );
	if ( ! draft.text && draft.attachments.length === 0 && ! draft.reply ) {
		unstored.delete( sessionId );
		try {
			window.localStorage.removeItem( STORAGE_PREFIX + sessionId );
		} catch {
			// Storage is unavailable.
		}
		return;
	}

	draftsBySessionId.set( sessionId, draft );
	unstored.add( sessionId );
	storeTimer ??= setTimeout( storeDrafts, STORAGE_DELAY_MS );
}

export function clearComposerDrafts(): void {
	draftsBySessionId.clear();
	unstored.clear();
	try {
		for ( const key of Object.keys( window.localStorage ) ) {
			if ( key.startsWith( STORAGE_PREFIX ) ) window.localStorage.removeItem( key );
		}
	} catch {
		// Storage is unavailable.
	}
}
