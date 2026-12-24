/**
 * Measures what a WordPress host allows a plugin to do over HTTP, for pulling and pushing sites
 * without SSH. See README.md. Uses only Node's own modules, as build.ts gives it to testers as one
 * file.
 */

import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { parseArgs } from 'util';
import { gzipSync } from 'zlib';

const RESULTS = path.join( import.meta.dirname, 'results' );
const KEY_FILE = path.join( RESULTS, 'key.pem' );
const PLUGIN = 'studio-host-probe';
const KB = 1024;
const MB = 1024 * KB;
const IMPORT_ROWS = 10_000;

type Env = { fileMods: boolean; [ setting: string ]: unknown };
type Echo = { bytes: number; authorization: boolean };
type Check = { name: string; needed: boolean; ok: boolean; detail: string };
type Result = { host: string; url: string; date: string; env: Env; checks: Check[] };

function loadKey(): crypto.KeyObject {
	fs.mkdirSync( RESULTS, { recursive: true } );
	if ( ! fs.existsSync( KEY_FILE ) ) {
		const { privateKey } = crypto.generateKeyPairSync( 'ed25519' );
		fs.writeFileSync( KEY_FILE, privateKey.export( { type: 'pkcs8', format: 'pem' } ), {
			mode: 0o600,
		} );
	}
	return crypto.createPrivateKey( fs.readFileSync( KEY_FILE ) );
}

// The 32 bytes of the public key, which end its DER form.
function publicKey( key: crypto.KeyObject ): string {
	const der = crypto.createPublicKey( key ).export( { type: 'spki', format: 'der' } );
	return der.subarray( -32 ).toString( 'base64' );
}

function siteUrl( value: string ): URL {
	const url = new URL( /^https?:\/\//.test( value ) ? value : `https://${ value }` );
	if ( url.protocol !== 'https:' && url.hostname !== 'localhost' ) {
		throw new Error( 'Use the site’s https:// address.' );
	}
	url.search = '';
	url.hash = '';
	url.pathname = url.pathname.replace( /\/*$/, '/' );
	return url;
}

class Host {
	private url: URL;
	private key: crypto.KeyObject;

	constructor( url: URL, key: crypto.KeyObject ) {
		this.url = url;
		this.key = key;
	}

	private async post( action: string, body: Uint8Array, target: URL ): Promise< Response > {
		const time = Math.floor( Date.now() / 1000 );
		const nonce = crypto.randomBytes( 16 ).toString( 'hex' );
		const hash = crypto.createHash( 'sha256' ).update( body ).digest( 'hex' );
		const message = [ PLUGIN, action, time, nonce, hash ].join( '\n' );
		const signature = crypto.sign( null, Buffer.from( message ), this.key ).toString( 'base64' );
		return fetch( target, {
			method: 'POST',
			redirect: 'manual',
			signal: AbortSignal.timeout( 200_000 ),
			headers: {
				'Content-Type': 'application/octet-stream',
				'User-Agent': 'WordPress-Studio-Host-Test/0.1',
				'X-Studio-Probe': `${ time }.${ nonce }.${ signature }`,
				// Not Basic: a security plugin could count that as a failed sign-in.
				Authorization: 'Studio test',
			},
			body: Buffer.from( body ),
		} );
	}

	private address( action: string ): URL {
		const target = new URL( this.url );
		target.searchParams.set( PLUGIN, action );
		return target;
	}

	async send< Data >(
		action: string,
		body: Uint8Array,
		target = this.address( action )
	): Promise< Data > {
		let response: Response;
		let text: string;
		try {
			response = await this.post( action, body, target );
			text = await response.text();
		} catch ( error ) {
			const { message, cause } = error as { message: string; cause?: { code?: string } };
			throw new Error( `no answer (${ cause?.code ?? message })` );
		}
		let data: ( Data & { refused?: string; error?: string } ) | undefined;
		try {
			data = JSON.parse( text ).studioHostProbe;
		} catch {
			// A page from the host, its firewall or WordPress rather than the plugin.
		}
		if ( response.ok && data ) {
			return data;
		}
		const location = response.headers.get( 'location' );
		throw new Error(
			data?.refused ??
				data?.error ??
				`a page answered instead of the plugin (HTTP ${ response.status }${
					location ? ` to ${ location }` : ''
				})`
		);
	}

	run< Data >( action: string, input: object = {} ): Promise< Data > {
		return this.send( action, Buffer.from( JSON.stringify( input ) ) );
	}

	// Sends the body and checks that the site received it whole.
	async echo( body: Uint8Array, target?: URL ): Promise< Echo > {
		const data = await this.send< Echo >( 'echo', body, target );
		if ( data.bytes !== body.length ) {
			throw new Error( `received ${ data.bytes } of ${ body.length } bytes` );
		}
		return data;
	}

	rest( pretty: boolean ): URL {
		const route = `${ PLUGIN }/v1/echo`;
		if ( pretty ) {
			return new URL( `wp-json/${ route }`, this.url );
		}
		const target = new URL( this.url );
		target.searchParams.set( 'rest_route', `/${ route }` );
		return target;
	}

	async download( megabytes: number ): Promise< number > {
		const body = Buffer.from( JSON.stringify( { megabytes } ) );
		const response = await this.post( 'download', body, this.address( 'download' ) );
		if ( ! response.ok ) {
			throw new Error( `HTTP ${ response.status }` );
		}
		return ( await response.arrayBuffer() ).byteLength;
	}
}

const speed = ( bytes: number, ms: number ) =>
	`${ ( bytes / MB / ( ms / 1000 ) ).toFixed( 1 ) } MB/s`;

// Tries each value until one fails, and says what the last one that worked was.
async function largest(
	values: number[],
	label: ( value: number ) => string,
	attempt: ( value: number ) => Promise< unknown >
): Promise< { value: number; detail: string } > {
	let value = 0;
	for ( const next of values ) {
		try {
			await attempt( next );
			value = next;
		} catch ( error ) {
			return {
				value,
				detail: `${ value ? label( value ) : 'none' }, then ${ label( next ) } failed: ${
					( error as Error ).message
				}`,
			};
		}
	}
	return { value, detail: `at least ${ label( value ) }` };
}

async function measure( host: Host, longWaits: boolean ) {
	const env = await host.run< Env >( 'env' );
	const checks: Check[] = [];
	const check = async (
		name: string,
		needed: boolean,
		test: () => Promise< { ok: boolean; detail: string } >
	) => {
		const { ok, detail } = await test().catch( ( error: Error ) => ( {
			ok: false,
			detail: error.message,
		} ) );
		checks.push( { name, needed, ok, detail } );
		console.log( `${ ok ? '✓' : needed ? '✗' : '–' } ${ name }: ${ detail }` );
	};
	const accepted = async ( body: Uint8Array, target?: URL ) => {
		await host.echo( body, target );
		return { ok: true, detail: 'accepted' };
	};

	const code = '<?php eval( base64_decode( $_POST["a"] ) ); system( "ls" ); ?>\n';
	const sql =
		"DROP TABLE wp_options; INSERT INTO wp_users VALUES (1,'a'); SELECT * FROM wp_users;\n";
	const small = crypto.randomBytes( KB );

	await check( 'Request through the home page', true, () => accepted( small ) );
	await check( 'Request through ?rest_route=', false, () => accepted( small, host.rest( false ) ) );
	await check( 'Request through /wp-json/', false, () => accepted( small, host.rest( true ) ) );
	await check( 'Authorization header arrives', false, async () => {
		const { authorization } = await host.echo( small );
		return { ok: authorization, detail: authorization ? 'yes' : 'removed on the way' };
	} );
	await check( 'Compressed PHP and SQL', true, () =>
		accepted( gzipSync( ( code + sql ).repeat( 500 ) ) )
	);
	await check( 'Plain PHP', false, () => accepted( Buffer.from( code ) ) );
	await check( 'Plain SQL', false, () => accepted( Buffer.from( sql ) ) );

	await check( 'Largest request', true, async () => {
		const { value, detail } = await largest(
			[ 256 * KB, 512 * KB, 900 * KB, 2 * MB, 4 * MB, 8 * MB, 16 * MB ],
			( bytes ) => ( bytes < MB ? `${ bytes / KB } KB` : `${ bytes / MB } MB` ),
			( bytes ) => host.echo( crypto.randomBytes( bytes ) )
		);
		return { ok: value >= 256 * KB, detail };
	} );
	await check( '40 pieces of 256 KB in a row', true, async () => {
		const start = Date.now();
		for ( let i = 0; i < 40; i++ ) {
			await host.echo( crypto.randomBytes( 256 * KB ) ).catch( ( error: Error ) => {
				throw new Error( `piece ${ i + 1 }: ${ error.message }` );
			} );
		}
		return { ok: true, detail: speed( 10 * MB, Date.now() - start ) };
	} );
	await check( '16 MB download', true, async () => {
		const start = Date.now();
		const bytes = await host.download( 16 );
		return {
			ok: bytes === 16 * MB,
			detail: bytes === 16 * MB ? speed( bytes, Date.now() - start ) : `cut at ${ bytes } bytes`,
		};
	} );
	// Together, as each only waits.
	await check( 'Longest request', true, async () => {
		const waits = [ 5, 25, 35, 65, ...( longWaits ? [ 130 ] : [] ) ];
		const answers = new Map(
			waits.map( ( seconds ) => [ seconds, host.run( 'wait', { seconds } ) ] )
		);
		await Promise.allSettled( answers.values() );
		const { value, detail } = await largest(
			waits,
			( seconds ) => `${ seconds } s`,
			( seconds ) => answers.get( seconds )!
		);
		return { ok: value >= 5, detail };
	} );

	await check( 'Database import in 5 s steps', true, async () => {
		let row = 0;
		let seconds = 0;
		let requests = 0;
		while ( row < IMPORT_ROWS ) {
			const step = await host.run< { row: number; seconds: number } >( 'import', {
				from: row,
				total: IMPORT_ROWS,
				seconds: 5,
			} );
			if ( step.row <= row ) {
				throw new Error( `stuck at row ${ row }` );
			}
			row = step.row;
			seconds += step.seconds;
			requests++;
		}
		return {
			ok: true,
			detail: `${ row } rows of 1 KB in ${ seconds.toFixed( 1 ) } s, ${ requests } requests`,
		};
	} );
	await check( 'Table swap and undo', true, async () => {
		const { swapped, undone, ms } = await host.run< {
			swapped: boolean;
			undone: boolean;
			ms: number;
		} >( 'swap' );
		return {
			ok: swapped && undone,
			detail: `swapped ${ swapped }, undone ${ undone }, ${ ms } ms`,
		};
	} );
	await check( 'MySQL 8 collation', false, async () => {
		const collations = await host.run< Record< string, boolean > >( 'collations' );
		const missing = Object.keys( collations ).filter( ( name ) => ! collations[ name ] );
		return {
			ok: ! missing.length,
			detail: missing.length ? `not supported: ${ missing.join( ', ' ) }` : 'supported',
		};
	} );
	await check( 'Folder swap in wp-content', true, async () => {
		const folders = await host.run< Record< string, { ok: boolean; error?: string } > >( 'files' );
		const failed = Object.entries( folders ).filter( ( [ , { ok } ] ) => ! ok );
		return {
			ok: ! failed.length && env.fileMods,
			detail:
				failed.map( ( [ name, { error } ] ) => `${ name }: ${ error }` ).join( ' ' ) ||
				( env.fileMods ? 'works in every folder' : 'works, but the site turns file changes off' ),
		};
	} );
	await check( 'Private folder in wp-content', false, async () => {
		const { url } = await host.run< { url: string } >( 'private' );
		const response = await fetch( url, { signal: AbortSignal.timeout( 30_000 ) } );
		const served = ( await response.text() ).includes( PLUGIN );
		return { ok: ! served, detail: served ? 'served to visitors' : `HTTP ${ response.status }` };
	} );
	await check( 'Site opens its own home page', true, async () => {
		const { status, error, ms } = await host.run< { status: number; error: string; ms: number } >(
			'loopback'
		);
		return { ok: status === 200, detail: error || `HTTP ${ status }, ${ ms } ms` };
	} );
	return { env, checks };
}

async function run( address: string, name: string | undefined, longWaits: boolean ) {
	const key = loadKey();
	const url = siteUrl( address );
	const host = new Host( url, key );
	try {
		await host.run( 'echo' );
	} catch ( error ) {
		const { message } = error as Error;
		if ( message !== 'not_approved' && message !== 'bad_signature' ) {
			throw new Error( `The test plugin on ${ url.host } can't be reached: ${ message }` );
		}
		console.log(
			`Approve this key on ${
				url.host
			}, under Tools > WordPress Studio host test, then run this again:\n\n${ publicKey( key ) }`
		);
		process.exitCode = 4;
		return;
	}

	let measured;
	try {
		measured = await measure( host, longWaits );
	} finally {
		const left = await host.run< { left: number } >( 'cleanup' ).then(
			( data ) => data.left,
			() => undefined
		);
		if ( left !== 0 ) {
			console.error(
				'Cleaning up failed: choose “Stop and clean up” on the site’s test page, then delete the plugin.'
			);
		}
	}
	const result: Result = {
		host: name ?? url.host,
		url: url.href,
		date: new Date().toISOString(),
		...measured,
	};
	const file = path.join( RESULTS, `${ result.host.replace( /[^\w.-]+/g, '-' ) }.json` );
	fs.writeFileSync( file, JSON.stringify( result, null, '\t' ) + '\n' );
	const failed = result.checks.filter( ( { needed, ok } ) => needed && ! ok );
	console.log(
		`\n${
			failed.length
				? `Pull and push need: ${ failed.map( ( item ) => item.name ).join( ', ' ) }.`
				: 'This host allows what pull and push need.'
		}\nSaved ${ path.relative( process.cwd(), file ) }`
	);
}

function summary() {
	const results: Result[] = fs.existsSync( RESULTS )
		? fs
				.readdirSync( RESULTS )
				.filter( ( file ) => file.endsWith( '.json' ) )
				.map( ( file ) => JSON.parse( fs.readFileSync( path.join( RESULTS, file ), 'utf8' ) ) )
		: [];
	if ( ! results.length ) {
		console.log( 'No results yet.' );
		return;
	}
	const cell = ( text: string ) => text.replace( /[\\|]/g, '\\$&' );
	console.log( `| Check | ${ results.map( ( { host } ) => cell( host ) ).join( ' | ' ) } |` );
	console.log( `| --- |${ ' --- |'.repeat( results.length ) }` );
	for ( const { name, needed } of results[ 0 ].checks ) {
		const cells = results.map( ( { checks } ) => {
			const found = checks.find( ( item ) => item.name === name );
			return found ? cell( `${ found.ok ? 'yes' : 'no' }: ${ found.detail }` ) : '';
		} );
		console.log( `| ${ name }${ needed ? ' (needed)' : '' } | ${ cells.join( ' | ' ) } |` );
	}
}

async function main() {
	const { values, positionals } = parseArgs( {
		allowPositionals: true,
		options: { name: { type: 'string' }, long: { type: 'boolean', default: false } },
	} );
	const [ command, address ] = positionals;
	if ( command === 'run' && address ) {
		await run( address, values.name, values.long );
	} else if ( command === 'summary' ) {
		summary();
	} else {
		const script = path.basename( import.meta.filename );
		console.log( `Usage: ${ script } run <site address> [--name <host>] [--long] | summary` );
		process.exitCode = 1;
	}
}

main().catch( ( error ) => {
	console.error( 'Error:', error.message );
	process.exit( 1 );
} );
