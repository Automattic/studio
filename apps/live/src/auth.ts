import { service } from './service';

// The WordPress.com sign-in, which the service's callback page leaves in this browser's storage.
// The token goes to WordPress.com only; the service knows the user by its own session cookie.

const STORAGE_KEY = 'studio-live:wpcom';

export interface LiveSignIn {
	token: string;
	expiresAt: number;
	user: { id: number; email: string; displayName: string };
}

export function readSignIn(): LiveSignIn | null {
	try {
		const stored = JSON.parse( localStorage.getItem( STORAGE_KEY ) ?? 'null' );
		if ( typeof stored?.token !== 'string' || ! ( stored.expiresAt > Date.now() ) ) {
			return null;
		}
		return {
			token: stored.token,
			expiresAt: stored.expiresAt,
			user: {
				id: Number( stored.user?.id ),
				email: stored.user?.email ?? '',
				displayName: stored.user?.displayName ?? '',
			},
		};
	} catch {
		return null;
	}
}

export async function hasLiveSession(): Promise< boolean > {
	const signIn = readSignIn();
	if ( ! signIn ) return false;

	try {
		const { user } = await service< { user: { id: string } } >( 'GET', '/auth/session' );
		return user.id === String( signIn.user.id );
	} catch {
		return false;
	}
}

// Leaves for WordPress.com, which comes back to the page the user was on.
export function startSignIn() {
	const returnTo = location.pathname + location.search;
	location.assign( `/auth/sign-in?return=${ encodeURIComponent( returnTo ) }` );
}

export async function signOut() {
	localStorage.removeItem( STORAGE_KEY );
	await fetch( '/auth/sign-out', { method: 'POST' } ).catch( () => undefined );
}

// Calls `listener` when another tab signs in or out.
export function onSignInChanged( listener: () => void ): () => void {
	const onStorage = ( event: StorageEvent ) => {
		if ( event.key === STORAGE_KEY ) {
			listener();
		}
	};
	window.addEventListener( 'storage', onStorage );
	return () => window.removeEventListener( 'storage', onStorage );
}
