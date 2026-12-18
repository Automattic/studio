import assert from 'node:assert/strict';
import { test } from 'vitest';
import { modalCredentials, parseProfiles } from '../modal/auth.mjs';

const TOML = `
[personal]
token_id = "ak-personal"
token_secret = "as-personal"

[wp-studio]
token_id = "ak-team"
token_secret = "as-team"
active = true
`;

test( 'modalCredentials: a token in the environment wins (CI)', () => {
	const creds = modalCredentials(
		{ MODAL_TOKEN_ID: 'ak-ci', MODAL_TOKEN_SECRET: 'as-ci' },
		() => TOML
	);
	assert.deepEqual( creds, {
		source: 'env',
		profile: null,
		tokenId: 'ak-ci',
		tokenSecret: 'as-ci',
	} );
} );

test( 'modalCredentials: otherwise the active profile, or MODAL_PROFILE', () => {
	assert.equal( modalCredentials( {}, () => TOML ).profile, 'wp-studio' );
	assert.equal(
		modalCredentials( { MODAL_PROFILE: 'personal' }, () => TOML ).tokenId,
		'ak-personal'
	);
	assert.deepEqual( Object.keys( parseProfiles( TOML ) ), [ 'personal', 'wp-studio' ] );
} );

test( 'modalCredentials: no sign-in says how to get one', () => {
	assert.throws( () => modalCredentials( {}, () => '' ), /MODAL_TOKEN_ID/ );
} );
