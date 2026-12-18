#!/usr/bin/env node
// Runs once in each Modal sandbox, before the bench: connects Studio and each
// CLI to the API keys in the Modal Secret (bench.config.json → modal.secretName).
//
// - Studio: writes the keys as providers into ~/.studio/config.json. Studio's
//   eval runner copies the providers from there into each run's own config
//   (isolateStudioConfig in apps/cli/ai/eval-runner.ts).
// - Claude Code reads ANTHROPIC_API_KEY itself.
// - Codex: `codex login --with-api-key` with OPENAI_API_KEY.
// - agy: logs in with GEMINI_API_KEY from its env once its settings say
//   "modelProvider": "gemini" (the key alone does nothing). AGY_CREDENTIALS
//   (a base64 .tar.gz of ~/.gemini/antigravity-cli) is still unpacked first
//   when the Secret has it.
//
// Prints one JSON line saying what is ready; never prints a key.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '..' );

// Studio's config version (CONFIG_VERSION in packages/common/lib/config/schema.ts).
const CONFIG_VERSION = 2;

// `existing` is the config.json the image's warm-up left, or {}. Each provider's
// shape follows its schema in packages/providers/<id>/config.ts; "api-key" is
// the method every one of them takes.
// agy's settings with the Gemini API as its provider, keeping what is there.
export function agySettings( existing ) {
	return { ...existing, modelProvider: 'gemini' };
}

export function studioConfig( existing, env, config ) {
	const configs = { ...( existing.providers?.configs ?? {} ) };
	if ( env.ANTHROPIC_API_KEY ) {
		configs.anthropic = { method: 'api-key', apiKey: env.ANTHROPIC_API_KEY };
	}
	if ( env.OPENAI_API_KEY ) {
		configs.openai = { method: 'api-key', apiKey: env.OPENAI_API_KEY };
	}
	if ( env.GEMINI_API_KEY ) {
		// The Mac's Gemini provider listed picked models; list the bench's.
		const models = Object.values( config.models )
			.filter( ( model ) => model.provider === 'google' )
			.map( ( model ) => ( { id: model.id, label: model.label ?? model.id } ) );
		configs.gemini = {
			method: 'api-key',
			apiKey: env.GEMINI_API_KEY,
			...( models.length ? { models } : {} ),
		};
	}
	return {
		...existing,
		version: existing.version ?? CONFIG_VERSION,
		providers: {
			...( existing.providers ?? {} ),
			// The stored id of Anthropic's API-key provider, as the Mac's config has it.
			selected: existing.providers?.selected ?? 'anthropic-api-key',
			configs,
		},
	};
}

function run( command, args, input ) {
	const result = spawnSync( command, args, { input, encoding: 'utf8' } );
	return result.status === 0;
}

function setup() {
	const env = process.env;
	const config = JSON.parse( readFileSync( path.join( ROOT, 'bench.config.json' ), 'utf8' ) );
	const studioDir = path.join( os.homedir(), '.studio' );
	const configFile = path.join( studioDir, 'config.json' );
	mkdirSync( studioDir, { recursive: true } );
	const existing = existsSync( configFile ) ? JSON.parse( readFileSync( configFile, 'utf8' ) ) : {};
	writeFileSync( configFile, JSON.stringify( studioConfig( existing, env, config ), null, 2 ), {
		mode: 0o600,
	} );

	const ready = {
		anthropic: Boolean( env.ANTHROPIC_API_KEY ),
		openai: Boolean( env.OPENAI_API_KEY ),
		gemini: Boolean( env.GEMINI_API_KEY ),
		codexLogin: false,
		agy: false,
		agyCredentials: false,
	};
	if ( env.OPENAI_API_KEY ) {
		ready.codexLogin = run( 'codex', [ 'login', '--with-api-key' ], env.OPENAI_API_KEY );
	}
	if ( env.AGY_CREDENTIALS ) {
		const archive = path.join( os.tmpdir(), 'agy-credentials.tgz' );
		writeFileSync( archive, Buffer.from( env.AGY_CREDENTIALS, 'base64' ), { mode: 0o600 } );
		mkdirSync( path.join( os.homedir(), '.gemini' ), { recursive: true } );
		ready.agyCredentials = run( 'tar', [
			'xzf',
			archive,
			'-C',
			path.join( os.homedir(), '.gemini' ),
		] );
	}
	if ( env.GEMINI_API_KEY ) {
		const dir = path.join( os.homedir(), '.gemini', 'antigravity-cli' );
		const file = path.join( dir, 'settings.json' );
		mkdirSync( dir, { recursive: true } );
		const current = existsSync( file ) ? JSON.parse( readFileSync( file, 'utf8' ) ) : {};
		writeFileSync( file, JSON.stringify( agySettings( current ), null, 2 ) );
		ready.agyApiKey = true;
	}
	// Google key is an a8c AI proxy token: route the Gemini API through it.
	if ( env.GEMINI_API_KEY && config.modal.geminiProxy ) {
		ready.geminiProxy = run( process.execPath, [
			path.join( ROOT, 'modal', 'gemini-proxy.mjs' ),
			'install',
		] );
	}
	ready.agy = run( 'agy', [ '--version' ] );
	console.log( `BENCH_SETUP ${ JSON.stringify( ready ) }` );
}

if ( process.argv[ 1 ] === fileURLToPath( import.meta.url ) ) setup();
