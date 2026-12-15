import { chmodSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import { closeKeptSshConnections } from '../kept-owner';
import { openSsh, uploadWpCli, withSsh } from '../shell';
import { HOST_PROFILES, useFakeServer } from './fake-ssh';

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
			expect( calls() ).toEqual( [ 'ControlMaster=yes', 'ControlMaster=no', 'own', '-O exit' ] );
		} );

		it( 'keeps a connection for the next process, and signs in again once it has closed', async () => {
			const onConnecting = vi.fn();
			const open = async () => ( await openSsh( site(), { keep: true, onConnecting } ) ).close();
			await open();
			await open();
			expect( calls() ).toEqual( [ 'ControlMaster=yes', '-O check' ] );
			// Only signing in counts as connecting.
			expect( onConnecting ).toHaveBeenCalledOnce();
			// The master ended, as it does once idle for five minutes.
			const [ socket ] = readdirSync(
				path.join( server.dir, `studio-ssh-${ os.userInfo().uid }` )
			);
			rmSync( path.join( server.dir, `studio-ssh-${ os.userInfo().uid }`, socket ) );
			await open();
			expect( calls() ).toEqual( [ 'ControlMaster=yes', '-O check', 'ControlMaster=yes' ] );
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
			expect( calls() ).toEqual( [ 'ControlMaster=yes', 'ControlMaster=yes' ] );
			vi.stubEnv( 'STUDIO_SSH_OWNER', 'app' );
			closeKeptSshConnections();
			expect( readdirSync( folder ) ).toEqual( [ expect.stringMatching( /^cli-/ ) ] );
			await open( 'cli' );
			expect( calls() ).toEqual( [
				'ControlMaster=yes',
				'ControlMaster=yes',
				'-O exit',
				'-O check',
			] );
		} );

		it( 'doesn’t keep a connection in a folder other users can open', async () => {
			const folder = path.join( server.dir, `studio-ssh-${ os.userInfo().uid }` );
			mkdirSync( folder, { mode: 0o755 } );
			chmodSync( folder, 0o755 );
			const ssh = await openSsh( site(), { keep: true } );
			await ssh.close();
			expect( readdirSync( folder ) ).toEqual( [] );
			expect( calls() ).toEqual( [ 'ControlMaster=yes', '-O exit' ] );
		} );

		it( 'signs in with the files a connection names instead of the user’s keys and known hosts', async () => {
			const identity = { key: '/tmp/studio key', knownHosts: '/tmp/known_hosts' };
			await withSsh( { ...site(), identity }, ( ssh ) => ssh.run( 'true' ) );
			const args = readFileSync( path.join( server.dir, 'args.log' ), 'utf8' );
			expect( args ).toContain( '-o IdentityFile="/tmp/studio key" -o IdentitiesOnly=yes' );
			expect( args ).toContain( '-o UserKnownHostsFile="/tmp/known_hosts"' );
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
			vi.stubEnv( 'PATH', `${ server.dir }${ path.delimiter }/usr/bin${ path.delimiter }/bin` );
			await expect(
				withSsh( site(), ( ssh ) => uploadWpCli( ssh, site() ) )
			).rejects.toMatchObject( { code: 'ssh_php' } );
		} );
	}
);
