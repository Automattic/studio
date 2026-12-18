// How the bench signs in to Modal. In CI: a token in MODAL_TOKEN_ID and
// MODAL_TOKEN_SECRET (a service user's token). On a computer: the person's own
// `modal token new` profile in ~/.modal.toml. Either way it must be a member
// of the workspace in bench.config.json → modal.workspace, so every job, image
// and result lives in the team's one place.
import { readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// The flat [profile] tables of a .modal.toml, as strings.
export function parseProfiles( text ) {
	const profiles = {};
	let current = null;
	for ( const raw of text.split( '\n' ) ) {
		const line = raw.trim();
		if ( ! line || line.startsWith( '#' ) ) continue;
		const section = /^\[([^\]]+)\]$/.exec( line );
		if ( section ) {
			current = profiles[ section[ 1 ].replace( /^"|"$/g, '' ) ] = {};
			continue;
		}
		const pair = /^([A-Za-z0-9_]+)\s*=\s*(.+)$/.exec( line );
		if ( pair && current ) current[ pair[ 1 ] ] = pair[ 2 ].trim().replace( /^"|"$/g, '' );
	}
	return profiles;
}

function readModalToml( env ) {
	const file = env.MODAL_CONFIG_PATH || path.join( os.homedir(), '.modal.toml' );
	try {
		return readFileSync( file, 'utf8' );
	} catch {
		return '';
	}
}

// { source: 'env' | 'profile', profile, tokenId, tokenSecret }. Never printed.
export function modalCredentials( env = process.env, readConfig = readModalToml ) {
	if ( env.MODAL_TOKEN_ID && env.MODAL_TOKEN_SECRET ) {
		return {
			source: 'env',
			profile: null,
			tokenId: env.MODAL_TOKEN_ID,
			tokenSecret: env.MODAL_TOKEN_SECRET,
		};
	}
	const profiles = parseProfiles( readConfig( env ) );
	const names = Object.keys( profiles );
	const name =
		( env.MODAL_PROFILE && profiles[ env.MODAL_PROFILE ] ? env.MODAL_PROFILE : null ) ??
		names.find( ( n ) => profiles[ n ].active === 'true' ) ??
		names[ 0 ];
	const profile = name ? profiles[ name ] : null;
	if ( ! profile?.token_id || ! profile?.token_secret ) {
		throw new Error(
			'No Modal sign-in. In CI, set MODAL_TOKEN_ID and MODAL_TOKEN_SECRET. ' +
				'On your computer, run `pip install modal && modal token new` and pick the team workspace.'
		);
	}
	return {
		source: 'profile',
		profile: name,
		tokenId: profile.token_id,
		tokenSecret: profile.token_secret,
	};
}

// A Modal client signed in as above, checked against the team's workspace.
export async function connectModal( config, { env = process.env } = {} ) {
	const credentials = modalCredentials( env );
	const { ModalClient } = await import( 'modal' );
	const client = new ModalClient( {
		tokenId: credentials.tokenId,
		tokenSecret: credentials.tokenSecret,
	} );
	const expected = config.modal?.workspace;
	let workspace = null;
	try {
		// The server can leave workspaceName empty and name the workspace in username.
		const lookup = await client.cpClient.workspaceNameLookup( {} );
		workspace = lookup.workspaceName || lookup.username || null;
	} catch {
		// Older servers or SDKs: carry on, the sandboxes will say if access is wrong.
	}
	if ( expected && workspace && workspace !== expected ) {
		client.close();
		const how =
			credentials.source === 'env'
				? 'MODAL_TOKEN_ID belongs to another workspace'
				: `your Modal profile "${ credentials.profile }" is in another workspace; switch with \`modal profile activate\``;
		throw new Error( `Modal workspace is "${ workspace }", not "${ expected }": ${ how }.` );
	}
	return { client, workspace, source: credentials.source, profile: credentials.profile };
}

// The env a sandbox gets to start more sandboxes (the detached orchestrator):
// the same token the launch used.
export function tokenEnv( env = process.env ) {
	const { tokenId, tokenSecret } = modalCredentials( env );
	return { MODAL_TOKEN_ID: tokenId, MODAL_TOKEN_SECRET: tokenSecret };
}
