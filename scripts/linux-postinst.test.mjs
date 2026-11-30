import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

const roots = [];
afterEach( () => {
	for ( const root of roots.splice( 0 ) ) {
		fs.rmSync( root, { recursive: true, force: true } );
	}
} );

function fixture( layout = '/usr/lib/studio' ) {
	const root = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-postinst-' ) );
	roots.push( root );
	const bin = path.join( root, 'tools' );
	fs.mkdirSync( bin );
	const node = path.join( root, layout, 'resources/bin/node' );
	fs.mkdirSync( path.dirname( node ), { recursive: true } );
	fs.writeFileSync( node, '#!/bin/sh\necho bundled-node\n', { mode: 0o755 } );
	fs.writeFileSync( `${ node }.cap`, 'cap_net_bind_service=ep' );
	const commands = {
		getcap: 'if [ -f "$1.cap" ]; then printf "%s " "$1"; cat "$1.cap"; fi',
		setcap: 'if [ "$1" = -r ]; then rm -f "$2.cap"; else printf "%s" "$1" > "$2.cap"; fi',
		getent: 'test "${GROUP_EXISTS:-1}" = 1',
		addgroup: 'printf "%s\\n" "$*" >> "$TEST_ROOT/groups"',
		chown: 'printf "%s\\n" "$*" >> "$TEST_ROOT/ownership"; test "${FAIL_CHOWN:-0}" = 0',
		// Simulated capabilities follow the inode when the installer atomically publishes it.
		mv: '/bin/mv "$@"; if [ -f "$2.cap" ]; then /bin/mv "$2.cap" "$3.cap"; fi',
	};
	for ( const [ name, body ] of Object.entries( commands ) ) {
		fs.writeFileSync( path.join( bin, name ), `#!/bin/sh\n${ body }\n`, { mode: 0o755 } );
	}
	const source = fs.readFileSync(
		new URL( '../apps/studio/installers/linux/postinst.sh', import.meta.url ),
		'utf8'
	);
	const script = path.join( root, 'postinst.sh' );
	fs.writeFileSync(
		script,
		source
			.replaceAll( '/usr/lib/studio', `${ root }/usr/lib/studio` )
			.replaceAll( '/opt/Studio', `${ root }/opt/Studio` )
			.replaceAll( '/opt/studio', `${ root }/opt/studio` )
	);
	return {
		root,
		node,
		run: ( env = {} ) =>
			spawnSync( '/bin/sh', [ script, 'configure' ], {
				encoding: 'utf8',
				env: { ...process.env, PATH: `${ bin }:/usr/bin:/bin`, TEST_ROOT: root, ...env },
			} ),
	};
}

describe.skipIf( process.platform === 'win32' )( 'Debian port-binding permissions', () => {
	it.each( [ '/usr/lib/studio', '/opt/Studio', '/opt/studio' ] )(
		'keeps ordinary Node unprivileged and restricts the binding copy in %s',
		( layout ) => {
			const { root, node, run } = fixture( layout );
			const result = run( { GROUP_EXISTS: '0' } );
			expect( result.status, result.stderr ).toBe( 0 );
			expect( fs.existsSync( `${ node }.cap` ) ).toBe( false );
			expect( fs.statSync( node ).mode & 0o777 ).toBe( 0o755 );
			const bindingNode = `${ node }-bind`;
			expect( fs.readFileSync( bindingNode, 'utf8' ) ).toBe( fs.readFileSync( node, 'utf8' ) );
			expect( fs.statSync( bindingNode ).mode & 0o777 ).toBe( 0o750 );
			expect( fs.readFileSync( `${ bindingNode }.cap`, 'utf8' ) ).toContain(
				'cap_net_bind_service'
			);
			expect( fs.readFileSync( path.join( root, 'ownership' ), 'utf8' ) ).toContain(
				'root:studio'
			);
			expect( fs.readFileSync( path.join( root, 'groups' ), 'utf8' ) ).toBe( '--system studio\n' );
		}
	);

	it( 'does not grant a capability if restricting ownership fails', () => {
		const { root, node, run } = fixture();
		const result = run( { FAIL_CHOWN: '1' } );
		expect( result.status ).not.toBe( 0 );
		expect( fs.existsSync( `${ node }.cap` ) ).toBe( false );
		expect( fs.existsSync( `${ node }-bind` ) ).toBe( false );
		expect( fs.readdirSync( path.dirname( node ) ) ).toEqual( [ 'node' ] );
		expect( fs.existsSync( path.join( root, 'ownership' ) ) ).toBe( true );
	} );

	it.each( [ 'remove', 'purge' ] )(
		'removes generated binding runtimes on package %s',
		( action ) => {
			const { root, node } = fixture();
			fs.writeFileSync( `${ node }-bind`, 'binding-runtime' );
			const source = fs.readFileSync(
				new URL( '../apps/studio/installers/linux/postrm.sh', import.meta.url ),
				'utf8'
			);
			const script = path.join( root, 'postrm.sh' );
			fs.writeFileSync(
				script,
				source
					.replaceAll( '/usr/lib/studio', `${ root }/usr/lib/studio` )
					.replaceAll( '/opt/Studio', `${ root }/opt/Studio` )
					.replaceAll( '/opt/studio', `${ root }/opt/studio` )
					.replaceAll( '/usr/local/share/ca-certificates', `${ root }/certificates` )
			);
			const result = spawnSync( '/bin/sh', [ script, action ], { encoding: 'utf8' } );
			expect( result.status, result.stderr ).toBe( 0 );
			expect( fs.existsSync( `${ node }-bind` ) ).toBe( false );
		}
	);

	it( 'can configure the package again without changing ordinary Node permissions', () => {
		const { node, run } = fixture();
		expect( run().status ).toBe( 0 );
		expect( run().status ).toBe( 0 );
		expect( fs.existsSync( `${ node }.cap` ) ).toBe( false );
		expect( fs.statSync( `${ node }-bind` ).mode & 0o777 ).toBe( 0o750 );
	} );
} );
