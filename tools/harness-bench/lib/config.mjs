// The bench's settings (bench.config.json), its task library (tasks/<id>/)
// and the agents it can drive. Names follow Harbor (harborframework.com): a
// task is a folder with instruction.md and task.toml, an agent is a harness
// (Studio or a coding CLI), a job is one launch and a trial one run in it.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve( path.dirname( fileURLToPath( import.meta.url ) ), '..' );
// The Studio checkout this tool lives in: the `local` Studio version.
export const REPO_ROOT = path.resolve( ROOT, '..', '..' );
export const CONFIG_FILE = path.join( ROOT, 'bench.config.json' );
export const TASKS_DIR = path.join( ROOT, 'tasks' );
// Jobs, Studio builds and the user's own tasks live outside the repo.
const HOME = process.env.STUDIO_BENCH_HOME || path.join( os.homedir(), '.studio-bench' );
export const JOBS_DIR = process.env.STUDIO_BENCH_JOBS || path.join( HOME, 'jobs' );
const USER_TASKS_DIR = path.join( HOME, 'tasks' );

// The agents, and which model providers each can run. Studio runs any model
// it has a provider for; a CLI runs only its own vendor's models.
export const AGENTS = {
	studio: { label: 'WordPress Studio', providers: null, bin: null, shim: null, mcp: false },
	'claude-code': {
		label: 'Claude Code',
		providers: [ 'anthropic' ],
		bin: 'claude',
		shim: 'claude-shim.mjs',
		mcp: true,
	},
	codex: {
		label: 'Codex CLI',
		providers: [ 'openai' ],
		bin: 'codex',
		shim: 'codex-shim.mjs',
		mcp: true,
	},
	antigravity: {
		label: 'Antigravity CLI',
		providers: [ 'google' ],
		bin: 'agy',
		shim: 'agy-shim.mjs',
		mcp: true,
	},
};

// Effort levels every agent understands: Studio's thinking levels without
// `off` (packages/providers/models.ts), and the CLIs' reasoning efforts.
export const EFFORTS = [ 'low', 'medium', 'high' ];
// Studio's default thinking level (DEFAULT_THINKING_LEVEL): Studio versions
// whose eval runner can't set one run at it.
export const DEFAULT_EFFORT = 'medium';

// A harness is how a model runs: in WordPress Studio, in the CLI its maker
// ships (Claude Code for Anthropic models, Codex for OpenAI, Antigravity for
// Google), or in that CLI with the Studio MCP. Picking a model and a harness
// names the agent, so the two never multiply.
export const HARNESSES = {
	studio: { label: 'WordPress Studio', hint: 'any model' },
	cli: { label: 'Its own CLI', hint: 'Claude Code, Codex or Antigravity, by the model maker' },
	'cli+mcp': {
		label: 'Its own CLI + Studio MCP',
		hint: 'the same CLI, with the Studio MCP server',
	},
};

export function nativeAgent( model ) {
	return (
		Object.keys( AGENTS ).find(
			( id ) => id !== 'studio' && AGENTS[ id ].providers?.includes( model?.provider )
		) ?? null
	);
}

// The agent a harness runs a model with, or null when the model's maker has no CLI here.
export function agentFor( harness, model ) {
	if ( harness === 'studio' ) return { agent: 'studio', mcp: false };
	const agent = nativeAgent( model );
	if ( ! agent || ! HARNESSES[ harness ] ) return null;
	return { agent, mcp: harness === 'cli+mcp' };
}

export const harnessOf = ( { agent, mcp } ) => {
	if ( agent === 'studio' ) return 'studio';
	return mcp ? 'cli+mcp' : 'cli';
};

// The binary a CLI agent runs: BENCH_<BIN>_BIN, else its usual name.
export function agentBin( agent ) {
	const bin = AGENTS[ agent ]?.bin;
	return bin ? process.env[ `BENCH_${ bin.toUpperCase() }_BIN` ] || bin : null;
}

export function loadConfig( file = CONFIG_FILE ) {
	const config = JSON.parse( readFileSync( file, 'utf8' ) );
	for ( const [ key, model ] of Object.entries( config.models ?? {} ) ) model.key = key;
	return config;
}

// The TOML that task.toml needs: [tables], and `key = value` with strings,
// numbers, booleans and arrays of those.
function parseToml( text ) {
	const out = {};
	let table = out;
	for ( const raw of text.split( /\r?\n/ ) ) {
		const line = raw.replace( /(^|\s)#.*$/, '' ).trim();
		if ( ! line ) continue;
		const header = /^\[([A-Za-z0-9_.-]+)\]$/.exec( line );
		if ( header ) {
			table = header[ 1 ].split( '.' ).reduce( ( at, key ) => ( at[ key ] ??= {} ), out );
			continue;
		}
		const pair = /^([A-Za-z0-9_-]+)\s*=\s*(.+)$/.exec( line );
		if ( ! pair ) throw new Error( `Can't read this TOML line: ${ raw }` );
		table[ pair[ 1 ] ] = tomlValue( pair[ 2 ].trim() );
	}
	return out;
}

function tomlValue( text ) {
	if ( text.startsWith( '[' ) && text.endsWith( ']' ) ) {
		const inner = text.slice( 1, -1 ).trim();
		if ( ! inner ) return [];
		return ( inner.match( /"(?:[^"\\]|\\.)*"|'[^']*'|[^,\s]+/g ) ?? [] ).map( tomlValue );
	}
	if ( text.startsWith( '"' ) ) return JSON.parse( text );
	if ( text.startsWith( "'" ) ) return text.slice( 1, -1 );
	if ( text === 'true' || text === 'false' ) return text === 'true';
	if ( /^[+-]?\d[\d_]*(\.\d+)?$/.test( text ) ) return Number( text.replace( /_/g, '' ) );
	throw new Error( `Can't read this TOML value: ${ text }` );
}

const tomlString = ( value ) => JSON.stringify( String( value ) );

function taskHash( text ) {
	return createHash( 'sha256' ).update( text.trim() ).digest( 'hex' ).slice( 0, 12 );
}

function readTask( dir, source = 'repo' ) {
	const text = readFileSync( path.join( dir, 'instruction.md' ), 'utf8' ).trim();
	const tomlFile = path.join( dir, 'task.toml' );
	const toml = existsSync( tomlFile ) ? parseToml( readFileSync( tomlFile, 'utf8' ) ) : {};
	const id = path.basename( dir );
	const meta = toml.metadata ?? {};
	return {
		id,
		title: meta.title || id,
		site: meta.site || null,
		tags: Array.isArray( meta.tags ) ? meta.tags : [],
		timeoutMs: toml.agent?.timeout_sec ? toml.agent.timeout_sec * 1000 : null,
		text,
		hash: taskHash( text ),
		source,
		dir,
	};
}

// The repo's predefined tasks, then the user's own (~/.studio-bench/tasks).
// A user task with the id of a repo task is skipped: an id names one task.
export function loadTasks(
	dirs = [
		[ TASKS_DIR, 'repo' ],
		[ USER_TASKS_DIR, 'user' ],
	]
) {
	const tasks = new Map();
	for ( const [ dir, source ] of dirs ) {
		if ( ! existsSync( dir ) ) continue;
		for ( const entry of readdirSync( dir, { withFileTypes: true } ) ) {
			if ( ! entry.isDirectory() || ! existsSync( path.join( dir, entry.name, 'instruction.md' ) ) )
				continue;
			const task = readTask( path.join( dir, entry.name ), source );
			if ( ! tasks.has( task.id ) ) tasks.set( task.id, task );
		}
	}
	return [ ...tasks.values() ].sort( ( a, b ) => a.id.localeCompare( b.id ) );
}

export const TASK_ID = /^[a-z0-9][a-z0-9-]{0,47}$/;

export function slugify( text ) {
	return String( text )
		.toLowerCase()
		.replace( /[^a-z0-9]+/g, '-' )
		.replace( /^-+|-+$/g, '' )
		.slice( 0, 48 );
}

// Writes a task folder; `dir` is the repo's tasks/ to share it, or the user's
// folder to keep it to this computer.
export function writeTask(
	{ id, title, site, tags = [], text, timeoutSec = 2700 },
	dir = USER_TASKS_DIR
) {
	if ( ! TASK_ID.test( id ) )
		throw new Error( `Task ids are lowercase letters, digits and dashes: "${ id }"` );
	if ( ! text?.trim() ) throw new Error( 'The instruction is empty.' );
	const taskDir = path.join( dir, id );
	if ( existsSync( taskDir ) ) throw new Error( `${ taskDir } already exists.` );
	mkdirSync( taskDir, { recursive: true } );
	writeFileSync( path.join( taskDir, 'instruction.md' ), `${ text.trim() }\n` );
	const toml = [ 'version = "1.0"', '', '[metadata]', `title = ${ tomlString( title || id ) }` ];
	if ( site ) toml.push( `site = ${ tomlString( site ) }` );
	toml.push(
		`tags = [${ tags.map( tomlString ).join( ', ' ) }]`,
		'',
		'[agent]',
		`timeout_sec = ${ timeoutSec }`,
		''
	);
	writeFileSync( path.join( taskDir, 'task.toml' ), toml.join( '\n' ) );
	return taskDir;
}
