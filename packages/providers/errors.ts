import { z } from 'zod';
import type { LiveChanges } from './types';

// The provider isn't connected, or its config no longer works; the message is for the user.
export class NotConnectedError extends Error {
	constructor( message: string ) {
		super( message );
		this.name = 'NotConnectedError';
	}
}

// Why connecting failed: the user declined, what came back is missing or
// rejected, the account's plan doesn't include it, or the provider couldn't confirm it.
export type ConnectFailure = 'denied' | 'invalid' | 'ineligible' | 'unverified';

// Connecting failed; the message is for the user.
export class ConnectError extends Error {
	constructor(
		message: string,
		readonly reason: ConnectFailure = 'invalid'
	) {
		super( message );
		this.name = 'ConnectError';
	}
}

// A remote site operation failed; the message is for the user, and `code`
// names the cause for analytics, such as `upload` or `remote_import`.
export class RemoteSiteError extends Error {
	readonly cause?: unknown;

	constructor(
		message: string,
		readonly code?: string,
		options?: { cause?: unknown }
	) {
		super( message );
		this.name = 'RemoteSiteError';
		this.cause = options?.cause;
	}
}

// A push stopped because the live site changed while it ran, before it replaced the live database.
export class LiveChangedError extends RemoteSiteError {
	constructor( readonly changes: LiveChanges ) {
		super( 'The live site changed during the push.', 'live_changed' );
		this.name = 'LiveChangedError';
	}
}

// The error code the site refused with, if it said why.
export function siteAbilityError( output: unknown ): string | undefined {
	return z.object( { error: z.string() } ).safeParse( output ).data?.error;
}
