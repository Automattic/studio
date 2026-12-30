import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { getProcessManagerPaths } from 'cli/lib/paths';
import { SocketRequestClient } from 'cli/lib/socket';

const daemonScript = path.resolve( import.meta.dirname, '../dist/cli/process-manager-daemon.mjs' );

it.skipIf( process.platform === 'win32' || ! fs.existsSync( daemonScript ) )(
	'stops managed processes and removes the eval config when its owner is killed',
	{ tags: [ 'e2e' ], timeout: 90_000 },
	async () => {
		// Unix sockets have a short path limit, even when CI sets a long TMPDIR.
		const home = fs.mkdtempSync( '/tmp/studio-eval-test-' );
		const { controlSocketPath } = getProcessManagerPaths( home );
		const fixture = path.join( home, 'child.cjs' );
		fs.writeFileSync( fixture, 'setInterval(() => {}, 1000);' );
		const owner = spawn(
			process.execPath,
			[
				'--input-type=module',
				'-e',
				`import { spawn } from 'node:child_process';
				const child = spawn(process.execPath, [process.argv[1], '--eval-owned'], {
					detached: true, stdio: ['ignore', 'ignore', 'inherit', 'ipc']
				});
				child.on('message', (configDir) => process.send({ configDir, pid: child.pid }));
				child.on('exit', (code) => process.exit(code ?? 1));`,
				daemonScript,
			],
			{
				env: { ...process.env, TMPDIR: home, STUDIO_PROCESS_MANAGER_HOME: home },
				stdio: [ 'ignore', 'ignore', 'inherit', 'ipc' ],
			}
		);
		const ownerExited = once( owner, 'exit' );
		let daemonPid: number | undefined;
		let childPid: number | undefined;
		try {
			const { configDir, pid } = await Promise.race( [
				once( owner, 'message' ).then( ( [ message ] ) => message ),
				ownerExited.then( () => {
					throw new Error( 'Eval owner exited before the daemon was ready' );
				} ),
			] );
			daemonPid = pid;
			expect( fs.existsSync( configDir ) ).toBe( true );
			const client = new SocketRequestClient( controlSocketPath, 10_000 );
			const response = await client.sendAndWaitForResponse( {
				type: 'start-process',
				requestId: 'start',
				processName: 'eval-fixture',
				scriptPath: fixture,
			} );
			expect( response ).toMatchObject( {
				type: 'result',
				payload: { process: { pid: expect.any( Number ) } },
			} );
			const { pid: managedPid } = ( response as { payload: { process: { pid: number } } } ).payload
				.process;
			childPid = managedPid;
			expect( process.kill( managedPid, 0 ) ).toBe( true );
			owner.kill( 'SIGKILL' );
			await expect( ownerExited ).resolves.toEqual( [ null, 'SIGKILL' ] );
			await vi.waitFor(
				() => {
					expect( () => process.kill( managedPid, 0 ) ).toThrow( /ESRCH/ );
					// The orphan's new parent may not reap it immediately in a container.
					const daemon = spawnSync( 'ps', [ '-o', 'stat=', '-p', String( pid ) ], {
						encoding: 'utf8',
					} );
					expect( daemon.error ).toBeUndefined();
					expect( daemon.stdout.trim() ).toMatch( /^(?:$|Z)/ );
					expect( fs.existsSync( configDir ) ).toBe( false );
				},
				{ timeout: 60_000, interval: 100 }
			);
			childPid = daemonPid = undefined;
		} finally {
			owner.kill( 'SIGKILL' );
			for ( const pid of [ childPid, daemonPid ] ) {
				if ( ! pid ) continue;
				try {
					process.kill( pid, 'SIGKILL' );
				} catch {
					// Best effort after a failed assertion; the process may already be gone.
				}
			}
			fs.rmSync( home, { recursive: true, force: true } );
		}
	}
);
