import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os, { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, vi } from 'vitest';

// An `ssh` that records its arguments and runs the remote command on this computer, as a server
// would, in a home folder of its own, with the login shell of its profile.
const FAKE_SSH = `#!/bin/sh
if [ "$1" = -G ]; then printf 'user deploy\\nhostname %s.test\\nport 22\\n' "$3"; exit 0; fi
printf '%s\\n' "$*" | tr '\\n' ' ' >> "$FAKE_SSH_ARGS.log"; echo >> "$FAKE_SSH_ARGS.log"
control=$(printf '%s\\n' "$@" | sed -n 's/^ControlPath=//p' | head -n 1)
if [ "$1" = -O ]; then
	case "$2" in
		check) [ -e "$control" ] || exit 255 ;;
		exit) rm -f "$control" ;;
	esac
	exit 0
fi
printf '%s\\n' "$@" > "$FAKE_SSH_ARGS"
if [ -n "$FAKE_SSH_FAIL" ]; then echo "$FAKE_SSH_FAIL" >&2; exit 255; fi
previous=
for arg; do
	[ "$arg" != -- ] || break
	if [ "$previous" = -W ]; then
		exec "$FAKE_SSH_NODE" -e '
			const [ , host, port ] = /^(.*):(\\d+)$/.exec(process.argv[1]);
			const remote = require("node:net").connect(Number(process.env.FAKE_SSH_PORT || port), process.env.FAKE_SSH_PORT ? "127.0.0.1" : host);
			remote.on("error", () => process.exit(255));
			remote.on("close", () => process.stdin.destroy());
			process.stdin.pipe(remote);
			remote.pipe(process.stdout);
		' "$arg"
	fi
	previous="$arg"
done
# Like 20i's gateway, which runs one session per connection: a shared connection's second one fails.
case "$FAKE_SSH_ONE_SESSION $*" in 1*' ControlMaster=no '*)
	echo 'SSH onward connection unavailable; session closed.' >&2; exit 255 ;;
esac
# A master keeps its socket until \`-O exit\`.
case " $* " in *' ControlMaster=yes '*) : > "$control" ;; esac
for command; do :; done
[ -z "$FAKE_SSH_GATEWAY" ] || command=$(printf '%s' "$command" | tr '\\n' ' ' | xargs printf '%s ')
# Scripts Studio sends on stdin, so a test can read what would run on the server.
case "$command" in *'exec sh -c $(cat)'*)
	script="$FAKE_SSH_ARGS.script"
	cat > "$script"
	cat "$script" >> "$FAKE_SSH_ARGS.scripts"
	exec "$FAKE_SSH_SHELL" -c "$command" < "$script"
	;;
esac
exec "$FAKE_SSH_SHELL" -c "$command"
`;

interface HostProfile {
	name: string;
	shell: string;
	// Like WP Engine's SSH gateway, which splits a command as a shell would, dropping its quotes and
	// backslashes, and joins the words back with spaces.
	gateway: boolean;
}

const GATEWAY: HostProfile = {
	name: 'a gateway that rewrites commands',
	shell: 'bash',
	gateway: true,
};

// The servers the suites run against, of those whose shell this computer has.
export const HOST_PROFILES = [
	GATEWAY,
	{ name: 'a plain sh login', shell: 'sh', gateway: false },
	{ name: 'a zsh login', shell: 'zsh', gateway: false },
].filter( ( { shell } ) => spawnSync( 'sh', [ '-c', `command -v ${ shell }` ] ).status === 0 );

// A `php` that runs the fake WP-CLI with what follows the phar's global flags, which it accepts
// only before the command, as with `WP_CLI_STRICT_ARGS_MODE`.
const FAKE_PHP = `#!/bin/sh
while [ "$1" = -d ]; do shift 2; done
shift
while [ "\${1#--}" != "$1" ]; do case "$1" in --url=*) export FAKE_URL="\${1#--url=}" ;; esac; shift; done
for arg; do
	case "$arg" in --allow-root | --skip-plugins | --skip-themes)
		echo "Error: Parameter errors: unknown $arg parameter" >&2; exit 1 ;;
	esac
done
exec "$(dirname "$0")/wp" "$@"
`;

/**
 * Puts a fake `ssh` first on PATH for each test, reaching a server of the given profile, and a `php`
 * that runs the given fake WP-CLI in place of Studio's; returns their folder.
 */
export function useFakeServer( wp: string, profile = GATEWAY ): { dir: string } {
	const server = { dir: '' };
	beforeEach( () => {
		server.dir = mkdtempSync( path.join( tmpdir(), 'studio-ssh-' ) );
		// The server has the MySQL client, so WP-CLI's own commands run rather than the PHP fallbacks.
		for ( const [ name, script ] of [
			[ 'ssh', FAKE_SSH ],
			[ 'wp', wp ],
			[ 'php', FAKE_PHP ],
			// Windows' own, for the tests that run as if on Windows.
			[ 'whoami', `#!/bin/sh\necho '"pc\\deploy","S-1-5-21-1-2-3-1001"'\n` ],
			[ 'icacls', '#!/bin/sh\nexit "${FAKE_ICACLS_EXIT:-0}"\n' ],
			[ 'mysql', '#!/bin/sh\n' ],
			[ 'mysqldump', '#!/bin/sh\n' ],
		] ) {
			writeFileSync( path.join( server.dir, name ), script );
			chmodSync( path.join( server.dir, name ), 0o755 );
		}
		vi.stubEnv( 'PATH', `${ server.dir }${ path.delimiter }${ process.env.PATH }` );
		vi.stubEnv( 'HOME', server.dir );
		// Kept connections go in the temporary folder, which each test has of its own.
		vi.stubEnv( 'TMPDIR', server.dir );
		// Worker threads don't pass a stubbed HOME to os.homedir(), which would be the user's own.
		vi.spyOn( os, 'homedir' ).mockReturnValue( server.dir );
		vi.stubEnv( 'FAKE_SSH_ARGS', path.join( server.dir, 'args' ) );
		vi.stubEnv( 'FAKE_SSH_SHELL', profile.shell );
		vi.stubEnv( 'FAKE_SSH_NODE', process.execPath );
		vi.stubEnv( 'FAKE_SSH_GATEWAY', profile.gateway ? '1' : '' );
		writeFileSync( path.join( server.dir, 'studio-wp-cli.phar' ), 'phar' );
		vi.stubEnv( 'STUDIO_WP_CLI_PHAR', path.join( server.dir, 'studio-wp-cli.phar' ) );
	} );
	afterEach( () => {
		vi.unstubAllEnvs();
		vi.restoreAllMocks();
		rmSync( server.dir, { recursive: true, force: true } );
	} );
	return server;
}
