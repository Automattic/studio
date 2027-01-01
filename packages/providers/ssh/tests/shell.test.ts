import {
	chmodSync,
	existsSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { startKeeper } from '../keeper';
import { closeKeptSshConnections } from '../kept-owner';
import { openSsh, uploadWpCli, withSsh } from '../shell';
import { HOST_PROFILES, useFakeServer } from './fake-ssh';

vi.mock( '../keeper', async ( importOriginal ) => {
	const keeper = await importOriginal< typeof import('../keeper') >();
	return { ...keeper, startKeeper: vi.fn( keeper.startKeeper ) };
} );

// The master signing in, then a session through it, which a server may refuse.
const SIGN_IN = [ 'ControlMaster=yes', 'ControlMaster=no' ];

describe.skipIf( process.platform === 'win32' ).each( HOST_PROFILES )(
	'SSH connections to $name',
	( profile ) => {
		const server = useFakeServer( '', profile );
		const site = () => {
			const folder = path.join( server.dir, 'www' );
			mkdirSync( folder, { recursive: true } );
			return { destination: 'deploy@acme.test', path: folder, php: 'php' };
		};
		const calls = () =>
			readFileSync( path.join( server.dir, 'args.log' ), 'utf8' )
				.trim()
				.split( '\n' )
				.map( ( call ) => /ControlMaster=\w+|-O \w+/.exec( call )?.[ 0 ] ?? 'own' );

		it.each( [
			[ 'a script', undefined ],
			[ 'a script that reads data', () => Readable.from( [ 'data' ] ) ],
		] )( 'runs %s byte for byte as Studio wrote it', async ( _, stdin ) => {
			const ascii = Array.from( { length: 127 }, ( _, index ) => String.fromCharCode( index + 1 ) );
			const text = `${ ascii.join( '' ) }\n  two  spaces\t%s %% \\n '"\\\n\né 日本 🙂`;
			await withSsh( site(), ( ssh ) =>
				ssh.run(
					`cat > "$HOME/script.txt" <<'STUDIO_END'\n${ text }\nSTUDIO_END\ncat > "$HOME/data.txt"`,
					{
						stdin: stdin?.(),
					}
				)
			);
			expect( readFileSync( path.join( server.dir, 'script.txt' ), 'utf8' ) ).toBe( `${ text }\n` );
			expect( readFileSync( path.join( server.dir, 'data.txt' ), 'utf8' ) ).toBe(
				stdin ? 'data' : ''
			);
		} );

		it( 'never forwards the agent or the display to the server', async () => {
			await withSsh( site(), ( ssh ) => ssh.run( 'true' ) );
			const connections = readFileSync( path.join( server.dir, 'args.log' ), 'utf8' )
				.trim()
				.split( '\n' )
				.filter( ( call ) => ! call.startsWith( '-O' ) );
			expect( connections ).not.toHaveLength( 0 );
			for ( const call of connections ) {
				expect( call ).toContain( '-o ForwardAgent=no -o ForwardX11=no' );
			}
		} );

		it( 'runs a script longer than a command line may be on Windows', async () => {
			const output = await withSsh( site(), ( ssh ) =>
				ssh.run( `: '${ 'x'.repeat( 40_000 ) }'\nprintf done` )
			);
			expect( output ).toBe( 'done' );
			const longest = Math.max(
				...readFileSync( path.join( server.dir, 'args.log' ), 'utf8' )
					.split( '\n' )
					.map( ( call ) => call.length )
			);
			expect( longest ).toBeLessThan( 2_000 );
		} );

		it( 'shares one connection between commands, and gives a transfer its own', async () => {
			await withSsh( site(), async ( ssh ) => {
				await ssh.run( 'true' );
				await ssh.transfer( 'true' );
			} );
			expect( calls() ).toEqual( [ ...SIGN_IN, 'ControlMaster=no', 'own', '-O exit' ] );
		} );

		it( 'connects for each command where the server runs one session per connection', async () => {
			vi.stubEnv( 'FAKE_SSH_ONE_SESSION', '1' );
			await withSsh( site(), async ( ssh ) => {
				expect( await ssh.run( 'echo one' ) ).toBe( 'one\n' );
				expect( await ssh.run( 'echo two' ) ).toBe( 'two\n' );
			} );
			expect( calls() ).toEqual( [ ...SIGN_IN, '-O exit', 'own', 'own' ] );
		} );

		it( 'keeps a keeper for the next process where the server runs one session per connection', async () => {
			vi.stubEnv( 'FAKE_SSH_ONE_SESSION', '1' );
			try {
				for ( const output of [ 'one', 'two' ] ) {
					const ssh = await openSsh( site(), { keep: true } );
					expect( await ssh.run( `echo ${ output }` ) ).toBe( `${ output }\n` );
					await ssh.close();
				}
				expect( calls() ).toEqual( [ ...SIGN_IN, '-O exit', 'own' ] );
			} finally {
				closeKeptSshConnections();
			}
		} );

		it( 'keeps a connection for the next process, and signs in again once it has closed', async () => {
			const onConnecting = vi.fn();
			const open = async () => ( await openSsh( site(), { keep: true, onConnecting } ) ).close();
			await open();
			await open();
			expect( calls() ).toEqual( [ ...SIGN_IN, '-O check' ] );
			// Only signing in counts as connecting.
			expect( onConnecting ).toHaveBeenCalledOnce();
			// The master ended, as it does once idle for five minutes.
			const [ socket ] = readdirSync(
				path.join( server.dir, `studio-ssh-${ os.userInfo().uid }` )
			);
			rmSync( path.join( server.dir, `studio-ssh-${ os.userInfo().uid }`, socket ) );
			await open();
			expect( calls() ).toEqual( [ ...SIGN_IN, '-O check', ...SIGN_IN ] );
			expect( onConnecting ).toHaveBeenCalledTimes( 2 );
		} );

		it( 'shares one sign-in between processes that reach the same server at once', async () => {
			const onConnecting = vi.fn();
			const open = async () => ( await openSsh( site(), { keep: true, onConnecting } ) ).close();
			await Promise.all( [ open(), open(), open() ] );
			// Counted in the whole log: calls made at once can share a line of it.
			const log = readFileSync( path.join( server.dir, 'args.log' ), 'utf8' );
			expect( log.match( /ControlMaster=yes/g ) ).toHaveLength( 1 );
			// Each one waited for the sign-in.
			expect( onConnecting ).toHaveBeenCalledTimes( 3 );
			expect(
				readdirSync( path.join( server.dir, `studio-ssh-${ os.userInfo().uid }` ) )
			).toHaveLength( 1 );
		} );

		it( 'keeps connections apart for each owner, and closes only its own', async () => {
			const folder = path.join( server.dir, `studio-ssh-${ os.userInfo().uid }` );
			const open = async ( owner: string ) => {
				vi.stubEnv( 'STUDIO_SSH_OWNER', owner );
				await ( await openSsh( site(), { keep: true } ) ).close();
			};
			await open( 'app' );
			await open( 'cli' );
			expect( calls() ).toEqual( [ ...SIGN_IN, ...SIGN_IN ] );
			vi.stubEnv( 'STUDIO_SSH_OWNER', 'app' );
			closeKeptSshConnections();
			expect( readdirSync( folder ) ).toEqual( [ expect.stringMatching( /^cli-/ ) ] );
			await open( 'cli' );
			expect( calls() ).toEqual( [ ...SIGN_IN, ...SIGN_IN, '-O exit', '-O check' ] );
		} );

		it( 'doesn’t keep a connection in a folder other users can open', async () => {
			const folder = path.join( server.dir, `studio-ssh-${ os.userInfo().uid }` );
			mkdirSync( folder, { mode: 0o755 } );
			chmodSync( folder, 0o755 );
			const ssh = await openSsh( site(), { keep: true } );
			await ssh.close();
			expect( readdirSync( folder ) ).toEqual( [] );
			expect( calls() ).toEqual( [ ...SIGN_IN, '-O exit' ] );
		} );

		it( 'signs in with the files a connection names instead of the user’s keys and known hosts', async () => {
			const identity = { key: '/tmp/studio key', knownHosts: '/tmp/known_hosts' };
			await withSsh( { ...site(), identity }, ( ssh ) => ssh.run( 'true' ) );
			const args = readFileSync( path.join( server.dir, 'args.log' ), 'utf8' );
			expect( args ).toContain( '-o IdentityFile="/tmp/studio key" -o IdentitiesOnly=yes' );
			expect( args ).toContain( '-o UserKnownHostsFile="/tmp/known_hosts"' );
			expect( args ).toContain( '-o IdentityAgent=none -o PubkeyAcceptedKeyTypes=ssh-ed25519' );
		} );

		it( 'leaves the user’s keys and agent to ssh when a connection names no files', async () => {
			await withSsh( site(), ( ssh ) => ssh.run( 'true' ) );
			const args = readFileSync( path.join( server.dir, 'args.log' ), 'utf8' );
			expect( args ).not.toMatch( /Identity|PubkeyAccepted|UserKnownHostsFile/ );
		} );

		it.each( [
			[
				'on Windows',
				'@  WARNING: UNPROTECTED PRIVATE KEY FILE!  @\r\nPermissions for \'C:\\\\key\' are too open.\r\nLoad key "C:\\\\key": bad permissions\r',
				/couldn’t use the private key: Permissions for 'C:.*key' are too open\.$/,
			],
			[
				'elsewhere',
				"@  WARNING: UNPROTECTED PRIVATE KEY FILE!  @\nPermissions 0644 for '/tmp/key' are too open.\nThis private key will be ignored.",
				/couldn’t use the private key: Permissions 0644 for '\/tmp\/key' are too open\.$/,
			],
		] )( 'says why ssh couldn’t use the private key %s', async ( _, reason, message ) => {
			vi.stubEnv(
				'FAKE_SSH_FAIL',
				`${ reason }\ndeploy@acme.test: Permission denied (publickey).`
			);
			await expect( withSsh( site(), ( ssh ) => ssh.run( 'true' ) ) ).rejects.toMatchObject( {
				code: 'ssh_auth',
				message: expect.stringMatching( message ),
			} );
		} );

		it( 'doesn’t send the user to a terminal over a key WordPress Studio made', async () => {
			vi.stubEnv( 'FAKE_SSH_FAIL', 'deploy@acme.test: Permission denied (publickey).' );
			const identity = { key: '/tmp/key', knownHosts: '/tmp/known_hosts' };
			const run = ( target: Parameters< typeof withSsh >[ 0 ] ) =>
				withSsh( target, ( ssh ) => ssh.run( 'true' ) );
			await expect( run( site() ) ).rejects.toThrow( 'in a terminal' );
			await expect( run( { ...site(), identity } ) ).rejects.toThrow(
				'didn’t accept the SSH key WordPress Studio added'
			);
		} );

		it( 'puts Studio’s WP-CLI on the server once, by its hash, in place of older ones', async () => {
			const folder = path.join( server.dir, '.studio-sync' );
			mkdirSync( folder );
			writeFileSync( path.join( folder, 'wp-cli-0123456789ab.phar' ), 'old' );
			const name = await withSsh( site(), ( ssh ) => uploadWpCli( ssh, site() ) );
			await withSsh( site(), ( ssh ) => uploadWpCli( ssh, site() ) );
			expect( name ).toMatch( /^wp-cli-[0-9a-f]{12}\.phar$/ );
			expect( readdirSync( folder ) ).toEqual( [ name ] );
			expect( readFileSync( path.join( folder, name ), 'utf8' ) ).toBe( 'phar' );
			expect( calls().filter( ( call ) => call === 'own' ) ).toHaveLength( 1 );
		} );

		it( 'keeps Studio’s files in WP Engine’s private folder, where they outlive the session', async () => {
			const folder = path.join( site().path, '_wpeprivate' );
			mkdirSync( folder );
			const name = await withSsh( site(), ( ssh ) => uploadWpCli( ssh, site() ) );
			expect( readdirSync( path.join( folder, '.studio-sync' ) ) ).toEqual( [ name ] );
		} );

		it( 'reports a command that exits with 255, as PHP does on a fatal error, as its own error', async () => {
			await expect(
				withSsh( site(), ( ssh ) =>
					ssh.run( 'echo "PHP Fatal error:  Allowed memory size exhausted"; exit 255' )
				)
			).rejects.toMatchObject( {
				code: 'ssh_command',
				message: 'PHP Fatal error:  Allowed memory size exhausted',
			} );
		} );

		it( 'says so when the server has no PHP', async () => {
			rmSync( path.join( server.dir, 'php' ) );
			// Look for PHP only in the fake server's home, without changing PATH for its shell.
			const noPhpSite = { ...site(), php: '"$HOME/php"' };
			await expect(
				withSsh( noPhpSite, ( ssh ) => uploadWpCli( ssh, noPhpSite ) )
			).rejects.toMatchObject( {
				code: 'ssh_php',
			} );
		} );
	}
);

describe.skipIf( process.platform === 'win32' ).each( HOST_PROFILES )(
	'SSH connections kept on Windows, to $name',
	( profile ) => {
		const server = useFakeServer( '', profile );
		const platform = process.platform;
		const site = () => {
			const folder = path.join( server.dir, 'www' );
			mkdirSync( folder, { recursive: true } );
			return { destination: 'deploy@acme.test', path: folder, php: 'php' };
		};
		const kept = () => path.join( server.dir, 'studio-ssh' );
		const keepers = () =>
			existsSync( kept() )
				? readdirSync( kept() ).filter( ( file ) => file.endsWith( '.json' ) )
				: [];
		const serverFolders = () =>
			readdirSync( server.dir ).filter( ( file ) => file.startsWith( 'studio-ssh.' ) );
		const signIns = () =>
			readFileSync( path.join( server.dir, 'args.log' ), 'utf8' ).match( /RequestTTY=no/g )
				?.length ?? 0;
		const until = async ( done: () => boolean ) => {
			for ( let wait = 0; ! done() && wait < 100; wait++ ) {
				await sleep( 50 );
			}
		};

		beforeEach( () => {
			Object.defineProperty( process, 'platform', { value: 'win32', configurable: true } );
		} );
		afterEach( () => {
			Object.defineProperty( process, 'platform', { value: platform, configurable: true } );
			for ( const file of keepers() ) {
				const { pid } = JSON.parse( readFileSync( path.join( kept(), file ), 'utf8' ) );
				try {
					process.kill( pid );
				} catch {
					// It closed already.
				}
			}
		} );

		it( 'keeps a connection for the next process, which skips signing in', async () => {
			const onConnecting = vi.fn();
			const first = await openSsh( site(), { keep: true, onConnecting } );
			expect( await first.run( 'echo one' ) ).toBe( 'one\n' );
			await first.close();
			const second = await openSsh( site(), { keep: true, onConnecting } );
			expect( await second.run( 'cat; printf two', { stdin: Readable.from( [ 'data ' ] ) } ) ).toBe(
				'data two'
			);
			await second.close();
			expect( signIns() ).toBe( 1 );
			expect( onConnecting ).toHaveBeenCalledOnce();
			// For 10 minutes.
			expect( startKeeper ).toHaveBeenCalledWith( expect.objectContaining( { idleMs: 600_000 } ) );
		} );

		it( 'shares one sign-in between processes that reach the same server at once', async () => {
			const onConnecting = vi.fn();
			const open = async () => {
				const ssh = await openSsh( site(), { keep: true, onConnecting } );
				const output = await ssh.run( 'printf ok' );
				await ssh.close();
				return output;
			};
			expect( await Promise.all( [ open(), open(), open() ] ) ).toEqual( [ 'ok', 'ok', 'ok' ] );
			expect( signIns() ).toBe( 1 );
			expect( onConnecting ).toHaveBeenCalledTimes( 3 );
			expect( keepers() ).toHaveLength( 1 );
		} );

		it( 'runs commands at once, byte for byte, with their own exit codes and output', async () => {
			const ascii = Array.from( { length: 127 }, ( _, index ) => String.fromCharCode( index + 1 ) );
			const text = `${ ascii.join( '' ) }\n  two  spaces\t%s %% \\n '"\\\n\né 日本 🙂`;
			const long = 'x'.repeat( 200_000 );
			const ssh = await openSsh( site(), { keep: true } );
			const chunks: Uint8Array[] = [];
			const [ slow, failed, copied, streamed ] = await Promise.all( [
				ssh.exec( 'sleep 1; echo slow' ),
				ssh.exec( 'echo out; echo err >&2; exit 3' ),
				ssh.run( 'cat', { stdin: Readable.from( [ Buffer.from( text ) ] ) } ),
				ssh.run( `printf '%s' '${ long }'`, {
					stdout: new WritableStream( { write: ( chunk ) => void chunks.push( chunk ) } ),
				} ),
			] );
			await ssh.close();
			expect( slow ).toMatchObject( { exitCode: 0, stdout: 'slow\n' } );
			expect( failed ).toMatchObject( { exitCode: 3, stdout: 'out\n', stderr: 'err\n' } );
			expect( copied ).toBe( text );
			expect( streamed ).toBe( '' );
			expect( Buffer.concat( chunks ).toString() ).toBe( long );
		} );

		it( 'keeps binary output and multi-byte errors separate across pipe reads', async () => {
			const binary = Buffer.alloc( 1024 * 1024 + 1, Buffer.from( [ 0, 10, 255 ] ) );
			const errors = '読み込みエラー 🙂\n'.repeat( 10_000 );
			writeFileSync( path.join( server.dir, 'out' ), binary );
			writeFileSync( path.join( server.dir, 'err' ), errors );
			const ssh = await openSsh( site(), { keep: true } );
			const chunks: Uint8Array[] = [];
			const [ output, empty ] = await Promise.all( [
				ssh.exec( 'cat "$HOME/out"; cat "$HOME/err" >&2', {
					stdout: new WritableStream( { write: ( chunk ) => void chunks.push( chunk ) } ),
				} ),
				ssh.exec( 'true' ),
			] );
			await ssh.close();
			expect( output ).toMatchObject( { exitCode: 0, stdout: '', stderr: errors } );
			expect( Buffer.concat( chunks ).equals( binary ) ).toBe( true );
			expect( empty ).toMatchObject( { exitCode: 0, stdout: '', stderr: '' } );
		} );

		it( 'reports a command that exits with 255, as PHP does on a fatal error, as its own error', async () => {
			const ssh = await openSsh( site(), { keep: true } );
			await expect(
				ssh.run( 'echo "PHP Fatal error:  Allowed memory size exhausted"; exit 255' )
			).rejects.toMatchObject( {
				code: 'ssh_command',
				message: 'PHP Fatal error:  Allowed memory size exhausted',
			} );
			await ssh.close();
		} );

		it( 'closes once idle, and the next process signs in again', async () => {
			const { startKeeper: start } =
				await vi.importActual< typeof import('../keeper') >( '../keeper' );
			vi.mocked( startKeeper ).mockImplementationOnce( ( options ) =>
				start( { ...options, idleMs: 300 } )
			);
			const onConnecting = vi.fn();
			const ssh = await openSsh( site(), { keep: true, onConnecting } );
			await ssh.run( 'true' );
			// Not while a process uses it.
			await sleep( 600 );
			expect( await ssh.run( 'printf still' ) ).toBe( 'still' );
			await ssh.close();
			await until( () => keepers().length === 0 && serverFolders().length === 0 );
			expect( keepers() ).toEqual( [] );
			// The server's side is gone too.
			expect( serverFolders() ).toEqual( [] );
			const next = await openSsh( site(), { keep: true, onConnecting } );
			expect( await next.run( 'printf again' ) ).toBe( 'again' );
			await next.close();
			expect( signIns() ).toBe( 2 );
			expect( onConnecting ).toHaveBeenCalledTimes( 2 );
		} );

		it( 'doesn’t keep a connection in a folder it can’t make private', async () => {
			vi.stubEnv( 'FAKE_ICACLS_EXIT', '5' );
			const ssh = await openSsh( site(), { keep: true } );
			expect( await ssh.run( 'printf ok' ) ).toBe( 'ok' );
			await ssh.close();
			expect( keepers() ).toEqual( [] );
		} );

		it( 'says why it couldn’t sign in', async () => {
			vi.stubEnv( 'FAKE_SSH_FAIL', 'deploy@acme.test: Permission denied (publickey).' );
			await expect( openSsh( site(), { keep: true } ) ).rejects.toMatchObject( {
				code: 'ssh_auth',
			} );
			expect( keepers() ).toEqual( [] );
		} );

		it( 'keeps a keeper for each owner, and closes only its own', async () => {
			const open = async ( owner: string ) => {
				vi.stubEnv( 'STUDIO_SSH_OWNER', owner );
				const ssh = await openSsh( site(), { keep: true } );
				const output = await ssh.run( 'printf ok' );
				await ssh.close();
				return output;
			};
			await open( 'app' );
			await open( 'cli' );
			expect( signIns() ).toBe( 2 );
			expect( keepers() ).toEqual( [
				expect.stringMatching( /^app-/ ),
				expect.stringMatching( /^cli-/ ),
			] );
			const [ app ] = keepers().map(
				( file ) => JSON.parse( readFileSync( path.join( kept(), file ), 'utf8' ) ).pid
			);
			vi.stubEnv( 'STUDIO_SSH_OWNER', 'app' );
			closeKeptSshConnections();
			expect( keepers() ).toEqual( [ expect.stringMatching( /^cli-/ ) ] );
			const running = () => {
				try {
					return process.kill( app, 0 );
				} catch {
					return false;
				}
			};
			await until( () => ! running() );
			expect( running() ).toBe( false );
			// The other owner's keeper still runs, without signing in again.
			expect( await open( 'cli' ) ).toBe( 'ok' );
			expect( signIns() ).toBe( 2 );
		} );

		it( 'reports a connection that closed during a turn', async () => {
			const ssh = await openSsh( site(), { keep: true } );
			const [ file ] = keepers();
			process.kill( JSON.parse( readFileSync( path.join( kept(), file ), 'utf8' ) ).pid );
			await expect( ssh.run( 'true' ) ).rejects.toMatchObject( { code: 'ssh_connect' } );
			await ssh.close();
		} );
	}
);
