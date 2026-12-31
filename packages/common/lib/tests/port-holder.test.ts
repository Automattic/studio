import { spawn } from 'node:child_process';
import { once } from 'node:events';
import net from 'node:net';
import { describe, expect, it } from 'vitest';
import {
	closePortHolder,
	findPortHolder,
	findPortConflict,
	getConflictPort,
	getAdminCloseCommand,
	getPortConflictMessage,
	parseNetstatListener,
	parsePsLine,
	parseProcNetListeners,
	resolvePortHolder,
} from '@studio/common/lib/port-holder';

function listen(): Promise< net.Server > {
	return new Promise( ( resolve ) => {
		const server = net.createServer();
		server.listen( 0, '127.0.0.1', () => resolve( server ) );
	} );
}

describe( 'findPortHolder', () => {
	it( 'names the process that listens on a port', async () => {
		const server = await listen();
		const { port } = server.address() as net.AddressInfo;

		const holder = await findPortHolder( port );
		server.close();

		// The test runner is itself a child of another Node process.
		expect( [ process.pid, process.ppid ] ).toContain( holder?.pid );
		expect( holder?.name ).toBeTruthy();
	} );

	it( 'finds nothing on a free port', async () => {
		const server = await listen();
		const { port } = server.address() as net.AddressInfo;
		await new Promise( ( resolve ) => server.close( resolve ) );

		expect( await findPortHolder( port ) ).toBeUndefined();
	} );
} );

describe( 'closePortHolder', () => {
	const startServer = async () => {
		const child = spawn( process.execPath, [
			'-e',
			"const s = require( 'net' ).createServer(); s.listen( 0, '127.0.0.1', () => console.log( s.address().port ) )",
		] );
		const [ output ] = ( await once( child.stdout, 'data' ) ) as [ Buffer ];
		return { child, port: Number( output.toString() ) };
	};

	it( 'closes the process that holds the port', async () => {
		const { child, port } = await startServer();
		const closed = once( child, 'exit' );

		await closePortHolder( port, child.pid! );
		await closed;

		expect( await findPortHolder( port ) ).toBeUndefined();
	} );

	it( 'leaves a process that is not the one asked for', async () => {
		const { child, port } = await startServer();

		await expect( closePortHolder( port, process.pid ) ).rejects.toThrow( 'is now using port' );
		expect( child.exitCode ).toBeNull();
		child.kill();
	} );
} );

describe( 'getAdminCloseCommand', () => {
	it( 'asks the process to quit before it kills it', () => {
		expect( getAdminCloseCommand( 1361, 'darwin' ) ).toBe(
			'kill -TERM 1361 && sleep 2; kill -KILL 1361 2>/dev/null; true'
		);
		expect( getAdminCloseCommand( 1361, 'win32' ) ).toBe( 'taskkill /PID 1361 /T /F' );
	} );

	it( 'refuses anything but a process id', () => {
		expect( () => getAdminCloseCommand( 1 ) ).toThrow( 'Invalid process' );
		expect( () => getAdminCloseCommand( Number( '12; rm -rf ~' ) ) ).toThrow( 'Invalid process' );
	} );
} );

describe( 'findPortConflict', () => {
	it( 'reads the port from a failed proxy start', async () => {
		const conflict = await findPortConflict(
			'Error: listen EADDRINUSE: address already in use :::443'
		);

		expect( conflict?.port ).toBe( 443 );
	} );

	it( 'reads a site port, also behind an IPv6 address', async () => {
		const conflict = await findPortConflict(
			'Failed to start WordPress server: listen EADDRINUSE: address already in use ::1:8881'
		);

		expect( conflict?.port ).toBe( 8881 );
	} );

	it( 'ignores other errors', async () => {
		expect( await findPortConflict( 'EACCES: permission denied :::80' ) ).toBe( undefined );
	} );
} );

describe( 'getConflictPort', () => {
	const refusedOnWindows =
		'Failed to start HTTP proxy server: Server child process "studio-proxy" exited before becoming ready.\n' +
		'[Proxy] Error starting HTTP server: Error: listen EACCES: permission denied 127.0.0.1:80';

	it( 'reads a port that Windows refuses with EACCES', () => {
		expect( getConflictPort( refusedOnWindows, 'win32' ) ).toBe( 80 );
	} );

	it( 'leaves EACCES alone where it means a missing privilege', () => {
		expect( getConflictPort( refusedOnWindows, 'linux' ) ).toBe( undefined );
		expect( getConflictPort( refusedOnWindows, 'darwin' ) ).toBe( undefined );
	} );

	it( 'still reads EADDRINUSE on every platform', () => {
		const inUse = 'listen EADDRINUSE: address already in use 127.0.0.1:443';
		expect( getConflictPort( inUse, 'win32' ) ).toBe( 443 );
		expect( getConflictPort( inUse, 'darwin' ) ).toBe( 443 );
	} );
} );

describe( 'getPortConflictMessage', () => {
	it( 'names the app that holds the port', () => {
		expect( getPortConflictMessage( { port: 80, holder: { pid: 1, name: 'MAMP' } } ) ).toContain(
			'MAMP is using port 80'
		);
	} );

	it( 'leaves custom domains out for a site port', () => {
		const message = getPortConflictMessage( { port: 8881, holder: { pid: 1, name: 'node' } } );

		expect( message ).toContain( 'node is using port 8881, which this site needs' );
		expect( message ).not.toContain( 'custom domain' );
	} );

	it( 'falls back to "another app" when the holder is hidden', () => {
		expect( getPortConflictMessage( { port: 443 } ) ).toContain( 'Another app is using port 443' );
	} );
} );

describe( 'parsers', () => {
	it( 'reads the listener from netstat output', () => {
		const output = [
			'  Proto  Local Address          Foreign Address        State           PID',
			'  TCP    0.0.0.0:8080           0.0.0.0:0              LISTENING       11',
			'  TCP    192.168.1.2:50080      1.2.3.4:80             ESTABLISHED     22',
			'  TCP    [::]:80                [::]:0                 LISTENING       4321',
		].join( '\r\n' );

		expect( parseNetstatListener( output, 80 ) ).toBe( 4321 );
		expect( parseNetstatListener( output, 443 ) ).toBeUndefined();
	} );

	it( 'reads the listening sockets from the Linux socket table', () => {
		const table = [
			'  sl  local_address rem_address   st tx_queue rx_queue tr tm->when retrnsmt   uid  timeout inode',
			'   0: 00000000:0050 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 41234 1 0000 100 0 0 10 0',
			'   1: 0100007F:1F90 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 55555 1 0000 100 0 0 10 0',
			'   2: 0100007F:C350 0100007F:0050 01 00000000:00000000 00:00000000 00000000  1000        0 66666 1 0000 100 0 0 10 0',
		].join( '\n' );

		expect( parseProcNetListeners( table, 80 ) ).toEqual( [ '41234' ] );
		expect( parseProcNetListeners( table, 443 ) ).toEqual( [] );
	} );
} );

describe( 'resolvePortHolder', () => {
	const processes = ( lines: string[] ) => {
		const table = new Map( lines.map( ( line ) => [ parsePsLine( line )!.pid, line ] ) );
		return async ( pid: number ) => parsePsLine( table.get( pid ) ?? '' );
	};

	it( 'names the app and its main server process, not a worker', async () => {
		const read = processes( [
			'1363 1361 nginx: worker process',
			'1361 1333 nginx: master process /Applications/Herd.app/Contents/Resources/nginx-arm64 -g daemon off;',
			'1333 1 /Library/PrivilegedHelperTools/de.beyondco.herd.helper',
		] );

		expect( await resolvePortHolder( 1363, read ) ).toEqual( { pid: 1361, name: 'Herd' } );
	} );

	it( 'names a plain program by its file name', async () => {
		const read = processes( [ '50 1 /usr/sbin/httpd -D FOREGROUND' ] );

		expect( await resolvePortHolder( 50, read ) ).toEqual( { pid: 50, name: 'httpd' } );
	} );

	it( 'closes one site of another WordPress Studio, not all of them', async () => {
		const read = processes( [
			'4939 95976 /usr/local/bin/node /work/studio/apps/cli/dist/cli/php-server-child.mjs',
			'95976 1 /usr/local/bin/node /work/studio/apps/cli/dist/cli/process-manager-daemon.mjs',
		] );

		expect( await resolvePortHolder( 4939, read ) ).toEqual( {
			pid: 4939,
			name: 'Another WordPress Studio site',
			isStudioSite: true,
		} );
	} );

	it( 'names a script by its file, and leaves the script that started it alone', async () => {
		const read = processes( [
			'70 60 node --inspect /srv/app/server.js',
			'60 1 node /srv/app/supervisor.js',
		] );

		expect( await resolvePortHolder( 70, read ) ).toEqual( {
			pid: 70,
			name: 'node (server.js)',
			shortName: 'node',
		} );
	} );

	it( 'keeps the listener when its parent is another program', async () => {
		const read = processes( [ '70 60 /usr/sbin/httpd -D FOREGROUND', '60 1 /bin/zsh -l' ] );

		expect( await resolvePortHolder( 70, read ) ).toEqual( { pid: 70, name: 'httpd' } );
	} );
} );
