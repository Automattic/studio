// Runs the SSH live-site evals (promptfoo.ssh.yaml) against a fresh SSH test server in Docker: the
// server of the SSH e2e tests (packages/providers/ssh/tests/server), with its site served over
// HTTP so the agent can open its pages. Arguments go to promptfoo, such as --filter-pattern.
//
//   npm run eval:ssh [-- --filter-pattern "<case>"]
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';

const root = path.resolve( import.meta.dirname, '../..' );
const image = 'studio-ssh-e2e-server';
const host = 'studio-eval-ssh';

const freePort = () =>
	new Promise( ( resolve, reject ) => {
		const server = createServer().listen( 0, '127.0.0.1', () => {
			const { port } = server.address();
			server.close( () => resolve( port ) );
		} );
		server.on( 'error', reject );
	} );

// Stopping the run still removes the server.
let stopped = false;
let child;
for ( const signal of [ 'SIGINT', 'SIGTERM' ] ) {
	process.on( signal, () => {
		stopped = true;
		child?.kill( signal );
	} );
}

async function waitFor( what, ready, timeoutMs = 180_000 ) {
	const deadline = Date.now() + timeoutMs;
	while ( ! ( await ready().catch( () => false ) ) ) {
		if ( stopped ) {
			throw new Error( 'Stopped' );
		}
		if ( Date.now() > deadline ) {
			throw new Error( `The SSH test server never got ${ what }` );
		}
		await new Promise( ( resolve ) => setTimeout( resolve, 1000 ) );
	}
}

const dir = mkdtempSync( path.join( os.tmpdir(), 'studio-eval-ssh-' ) );
const container = `studio-eval-ssh-${ process.pid }`;
let status = 1;
try {
	execFileSync( 'docker', [ 'build', '-q', '-t', image, 'packages/providers/ssh/tests/server' ], {
		cwd: root,
		stdio: [ 'ignore', 'ignore', 'inherit' ],
	} );
	const key = path.join( dir, 'key' );
	execFileSync( 'ssh-keygen', [ '-q', '-t', 'ed25519', '-N', '', '-f', key ] );
	const [ sshPort, webPort ] = [ await freePort(), await freePort() ];
	const url = `http://localhost:${ webPort }`;
	execFileSync( 'docker', [
		'run',
		'-d',
		'--name',
		container,
		'-p',
		`127.0.0.1:${ sshPort }:2222`,
		'-p',
		`127.0.0.1:${ webPort }:8080`,
		'-v',
		`${ key }.pub:/key.pub:ro`,
		'-e',
		'KIND=bash',
		'-e',
		`WEB_URL=${ url }`,
		image,
	] );
	await waitFor( 'ready', async () =>
		execFileSync( 'docker', [ 'logs', container ], { encoding: 'utf8' } ).includes(
			'SSH server ready'
		)
	);
	await waitFor( 'its site served', async () => ( await fetch( url ) ).ok );

	// An `ssh` that reaches the server as `studio-eval-ssh`, with its own key and known hosts.
	const config = path.join( dir, 'ssh_config' );
	const knownHosts = path.join( dir, 'known_hosts' );
	writeFileSync(
		config,
		`Host ${ host }\n\tHostName 127.0.0.1\n\tPort ${ sshPort }\n\tUser deploy\n\tIdentityFile ${ key }\n\tIdentitiesOnly yes\n\tUserKnownHostsFile ${ knownHosts }\n`
	);
	writeFileSync(
		knownHosts,
		execFileSync( 'ssh-keyscan', [ '-p', String( sshPort ), '127.0.0.1' ], {
			stdio: [ 'ignore', 'pipe', 'ignore' ],
		} )
	);
	const bin = path.join( dir, 'bin' );
	mkdirSync( bin );
	writeFileSync( path.join( bin, 'ssh' ), `#!/bin/sh\nexec /usr/bin/ssh -F ${ config } "$@"\n`, {
		mode: 0o755,
	} );

	if ( stopped ) {
		throw new Error( 'Stopped' );
	}
	child = spawn(
		'npx',
		[
			'promptfoo@0.121.4',
			'eval',
			'-c',
			path.join( import.meta.dirname, 'promptfoo.ssh.yaml' ),
			...process.argv.slice( 2 ),
		],
		{
			cwd: root,
			stdio: 'inherit',
			env: {
				...process.env,
				PATH: `${ bin }${ path.delimiter }${ process.env.PATH }`,
				STUDIO_EVAL_SSH_SITE: `${ host }:/var/www/html`,
				STUDIO_EVAL_SSH_SITE_URL: url,
			},
		}
	);
	status = await new Promise( ( resolve ) =>
		child.on( 'close', ( code ) => resolve( code ?? 1 ) )
	);
} finally {
	spawnSync( 'docker', [ 'rm', '-f', container ], { stdio: 'ignore' } );
	rmSync( dir, { recursive: true, force: true } );
}
process.exit( status );
