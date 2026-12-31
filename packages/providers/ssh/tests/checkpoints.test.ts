import { spawnSync } from 'node:child_process';
import {
	chmodSync,
	existsSync,
	mkdirSync,
	readFileSync,
	readdirSync,
	realpathSync,
	symlinkSync,
	utimesSync,
	writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { sshSites } from '../sites';
import { shellQuote } from '../shell';
import { useFakeServer } from './fake-ssh';

const php = spawnSync( 'sh', [ '-c', 'command -v php' ], { encoding: 'utf8' } ).stdout?.trim();
const FAKE_WP = `#!/bin/sh
case "$1 $2" in
	'db prefix') echo wp_ ;;
	'db tables') echo wp_posts ;;
	'db export')
		[ -z "$FAIL_SAVE" ] || { echo 'Could not export' >&2; exit 1; }
		echo 'CREATE TABLE \`wp_posts\` (id int);' > "$3" ;;
	'db import') cat > "$HOME/staged.sql" ;;
	'eval --skip-wordpress') exec ${ shellQuote(
		php || ''
	) } -r 'class WP_CLI { static function error( $message ) { fwrite( STDERR, $message ); exit(1); } } '"$3" ;;
	'eval '*studio-engine:*) echo studio-engine:mysql ;;
	'eval '*RENAME*) touch "$HOME/swapped" ;;
	'cache flush') touch "$HOME/flushed" ;;
esac
`;

function write( file: string, data: string | Buffer ) {
	mkdirSync( path.dirname( file ), { recursive: true } );
	writeFileSync( file, data );
}

describe.skipIf( process.platform === 'win32' )( 'SSH checkpoints', () => {
	const server = useFakeServer( FAKE_WP );
	const checkpoints = sshSites.checkpoints!;
	// Resolved, as the server writes it: macOS links its temporary folder.
	const root = () => path.join( realpathSync( server.dir ), "site's files" );
	const content = () => path.join( root(), 'wp-content' );
	const folder = ( id: string ) => path.join( realpathSync( server.dir ), '.studio-sync', id );
	const site = () => ( {
		id: `deploy@acme.test:${ root() }`,
		name: 'Acme',
		url: 'https://acme.test',
		contentDir: content(),
	} );
	const backup = ( time: number, owner?: string ) => {
		const id = `push-${ time }`;
		write( path.join( folder( id ), 'old/plugins/demo/old.php' ), 'old' );
		if ( owner ) write( path.join( folder( id ), 'manifest' ), `${ owner }\n${ time }\n` );
		return id;
	};
	const day = 86_400_000;
	const today = Math.floor( Date.now() / day ) * day;
	const at = ( daysAgo: number, ms = 0 ) => today - daysAgo * day + ms;
	const fakeCommand = ( name: string, script: string ) => {
		const file = path.join( server.dir, name );
		write( file, `#!/bin/sh\n${ script }` );
		chmodSync( file, 0o755 );
	};

	it( 'lists this site and legacy backups, but refuses other sites and unknown origins', async () => {
		mkdirSync( root() );
		const legacy = backup( 1000 );
		const other = backup( 2000, '/another/site' );
		const own = backup( 3000, root() );
		const list = await checkpoints.list( undefined, site() );
		expect( list.map( ( item ) => item.id ) ).toEqual( [ own, legacy ] );
		expect( list[ 1 ].unknownOrigin?.path ).toBe( folder( legacy ) );
		await expect( checkpoints.restore( undefined, site(), legacy ) ).rejects.toThrow(
			'no manifest'
		);
		await expect( checkpoints.restore( undefined, site(), other ) ).rejects.toThrow(
			'belongs to this site'
		);
		expect( existsSync( path.join( content(), 'plugins/demo' ) ) ).toBe( false );
	} );

	it( 'rejects a bad ID before any SSH command', async () => {
		await expect( checkpoints.restore( undefined, site(), 'push-123; exit' ) ).rejects.toThrow(
			'Invalid'
		);
		expect( existsSync( path.join( server.dir, 'args.log' ) ) ).toBe( false );
	} );

	it( 'replaces whole folders, leaves host links alone, and retains the source and other sites', async () => {
		const id = backup( 1000, root() );
		const own = [ backup( 2000, root() ), backup( 3000, root() ) ];
		const other = backup( 4000, '/another/site' );
		const demo = path.join( content(), 'plugins/demo' );
		const managed = path.join( server.dir, 'managed' );
		write( path.join( demo, 'current.php' ), 'current' );
		write( path.join( managed, 'managed.php' ), 'keep' );
		write( path.join( folder( id ), 'old/plugins/linked/old.php' ), 'old' );
		write( path.join( folder( id ), 'old/themes/removed/style.css' ), 'old' );
		symlinkSync( managed, path.join( content(), 'plugins/linked' ) );
		const undo = ( await checkpoints.restore( undefined, site(), id ) )!;
		expect( readdirSync( demo ) ).toEqual( [ 'old.php' ] );
		expect( existsSync( path.join( content(), 'themes/removed/style.css' ) ) ).toBe( true );
		expect( readdirSync( managed ) ).toEqual( [ 'managed.php' ] );
		expect( ( await checkpoints.list( undefined, site() ) ).map( ( item ) => item.id ) ).toEqual( [
			undo,
			own[ 1 ],
			own[ 0 ],
			id,
		] );
		expect( existsSync( folder( other ) ) ).toBe( true );
		// The others were saved before manifests said why.
		expect(
			( await checkpoints.list( undefined, site() ) ).map( ( item ) => item.savedBefore )
		).toEqual( [ 'restore', undefined, undefined, undefined ] );
		await checkpoints.restore( undefined, site(), undo );
		expect( readdirSync( demo ) ).toEqual( [ 'current.php' ] );
		expect( existsSync( path.join( content(), 'themes/removed' ) ) ).toBe( false );
	} );

	it.each( [
		{ space: 'available', keptDays: [ 1, 2, 7 ], blocks: '2000000' },
		{ space: 'low', keptDays: [], blocks: '1' },
		{ space: 'unknown', keptDays: [], blocks: '' },
		{ space: 'reclaimed', keptDays: [ 1, 2 ], blocks: '1' },
		{ space: 'available but over the limit', keptDays: [ 1 ], blocks: '2000000' },
	] )(
		'keeps the right daily checkpoints with $space space',
		async ( { space, keptDays, blocks } ) => {
			vi.spyOn( Date, 'now' ).mockReturnValue( at( 0, 4 ) );
			const applying = backup( at( 0, 3 ), root() );
			mkdirSync( path.join( folder( applying ), 'site' ) );
			const recent = [ backup( at( 0, 2 ), root() ), backup( at( 0, 1 ), root() ) ];
			backup( at( 0 ), root() );
			const daily = [ 1, 2, 7 ].map( ( daysAgo ) => backup( at( daysAgo, 1 ), root() ) );
			const duplicates = [ backup( at( 2 ), root() ), backup( at( 7 ), root() ) ];
			const expired = backup( at( 8, day - 1 ), root() );
			const other = [ 1, 2, 7, 8 ].map( ( daysAgo ) =>
				backup( at( daysAgo, 2 ), '/another/site' )
			);
			// A newer mtime must not make an older ID look like the latest backup of its day.
			utimesSync( folder( duplicates[ 0 ] ), new Date(), new Date() );
			write( path.join( folder( daily[ 1 ] ), 'manifest' ), `${ root() }\n1\n` );
			fakeCommand(
				'df',
				`
[ "$1" = -Pk ] && [ "$2" = ${ shellQuote( path.dirname( folder( expired ) ) ) } ] || exit 1
${
	blocks
		? `
blocks=${ blocks }
${ space === 'reclaimed' ? `[ -d ${ shellQuote( folder( daily[ 2 ] ) ) } ] || blocks=2000000` : '' }
printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\\n/dev/test 3000000 1 %s 1%% /\\n' "$blocks"`
		: 'exit 1'
}`
			);
			// Each takes up more than half of what daily checkpoints may.
			if ( space.includes( 'limit' ) ) fakeCommand( 'du', 'echo "600000 $2"' );
			const undo = ( await checkpoints.restore( undefined, siteWithContent(), recent[ 0 ] ) )!;
			const kept = [
				undo,
				applying,
				...recent,
				...other,
				...keptDays.map( ( daysAgo ) => daily[ [ 1, 2, 7 ].indexOf( daysAgo ) ] ),
			];
			expect(
				readdirSync( path.dirname( folder( undo ) ) )
					.filter( ( name ) => name.startsWith( 'push-' ) )
					.sort()
			).toEqual( kept.sort() );
		}
	);

	function siteWithContent() {
		mkdirSync( content(), { recursive: true } );
		return site();
	}

	it.each( [
		{ count: 2, recentDays: [ 2, 3 ] },
		{ count: 3, recentDays: [ 2, 3 ] },
		{ count: 3, recentDays: [ 2, 3, 4, 7 ] },
	] )(
		'prunes unknown origins with $count checkpoints and recent folders from days $recentDays',
		async ( { count, recentDays } ) => {
			vi.spyOn( Date, 'now' ).mockReturnValue( at( 0, 3 ) );
			const source = backup( at( 1 ), root() );
			if ( count === 3 ) backup( at( 2 ), root() );
			const recent = recentDays.map( ( daysAgo ) => backup( at( daysAgo, 3 ) ) );
			const old = [ 8, 9 ].map( ( daysAgo ) => backup( at( daysAgo, 3 ) ) );
			const pending = backup( at( 6 ), root() );
			const abandoned = backup( at( 5 ), root() );
			for ( const id of [ pending, abandoned ] ) write( path.join( folder( id ), 'pending' ), '' );
			utimesSync( path.join( folder( abandoned ), 'pending' ), at( 2 ) / 1000, at( 2 ) / 1000 );
			// Neither another site's checkpoint nor a pending push counts toward the minimum.
			const other = backup( at( 9 ), '/another/site' );
			await checkpoints.restore( undefined, siteWithContent(), source );
			expect( recent.every( ( id ) => existsSync( folder( id ) ) ) ).toBe( true );
			expect( old.map( ( id ) => existsSync( folder( id ) ) ) ).toEqual( [ count === 2, false ] );
			expect( existsSync( folder( pending ) ) ).toBe( true );
			expect( existsSync( folder( abandoned ) ) ).toBe( false );
			expect( existsSync( folder( other ) ) ).toBe( true );
		}
	);

	it( 'completes the restore even if pruning cannot remove a checkpoint', async () => {
		const source = backup( at( 1 ), root() );
		backup( at( 2 ), root() );
		const expired = backup( at( 8 ), root() );
		fakeCommand(
			'rm',
			`
for arg do
	if [ "$arg" = ${ shellQuote( folder( expired ) ) } ]; then
		touch "$HOME/prune-failed"
		exit 1
	fi
done
exec /bin/rm "$@"`
		);
		await checkpoints.restore( undefined, siteWithContent(), source );
		expect( existsSync( path.join( server.dir, 'prune-failed' ) ) ).toBe( true );
		expect( existsSync( path.join( content(), 'plugins/demo/old.php' ) ) ).toBe( true );
	} );

	describe.skipIf( ! php )( 'database restore', () => {
		const row =
			"INSERT INTO `wp_posts` VALUES (1, 'a;\nALTER TABLE `wp_posts` DISABLE KEYS;\n-- not a comment\n/* still data */');";
		function dump( id: string ) {
			write(
				path.join( folder( id ), 'backup.sql.gz' ),
				gzipSync(
					[
						'/*M!999999\\- enable the sandbox mode */',
						'--',
						"-- What's here? ;",
						'/* comment; */ DROP TABLE IF EXISTS `wp_posts`;',
						'CREATE TABLE `wp_posts` (id int, content text);',
						// MariaDB 11's mysqldump wraps the rows in a transaction.
						'SET @OLD_AUTOCOMMIT=@@AUTOCOMMIT, @@AUTOCOMMIT=0;',
						'LOCK TABLES `wp_posts` WRITE;',
						'/*!40000 ALTER TABLE `wp_posts` DISABLE KEYS */;',
						row,
						'/*!40000 ALTER TABLE `wp_posts` ENABLE KEYS */;',
						'UNLOCK TABLES;',
						'COMMIT;',
						'SET AUTOCOMMIT=@OLD_AUTOCOMMIT;',
					].join( '\n' )
				)
			);
		}

		it( 'leaves the site alone when saving its current state fails', async () => {
			const id = backup( 1000, root() );
			dump( id );
			const live = path.join( content(), 'plugins/demo/current.php' );
			write( live, 'current' );
			vi.stubEnv( 'FAIL_SAVE', '1' );
			await expect( checkpoints.restore( undefined, site(), id ) ).rejects.toThrow(
				'Could not export'
			);
			expect( readFileSync( live, 'utf8' ) ).toBe( 'current' );
			expect( existsSync( path.join( server.dir, 'staged.sql' ) ) ).toBe( false );
			expect( existsSync( path.join( server.dir, 'swapped' ) ) ).toBe( false );
			expect( ( await checkpoints.list( undefined, site() ) ).map( ( item ) => item.id ) ).toEqual(
				[ id ]
			);
		} );

		it( 'stages dump table names without touching SQL-shaped row data', async () => {
			const id = backup( 1000, root() );
			dump( id );
			mkdirSync( root() );
			await checkpoints.restore( undefined, site(), id );
			const staged = readFileSync( path.join( server.dir, 'staged.sql' ), 'utf8' );
			expect( staged ).toContain( 'DROP TABLE IF EXISTS `studio_new_posts`;' );
			expect( staged ).toContain( 'LOCK TABLES `studio_new_posts` WRITE;' );
			expect( staged ).toContain( '/*!40000 ALTER TABLE `studio_new_posts` DISABLE KEYS */;' );
			expect( staged ).toContain(
				row.replace( 'INSERT INTO `wp_posts`', 'INSERT INTO `studio_new_posts`' )
			);
			expect( staged ).not.toContain( 'sandbox mode' );
			expect( existsSync( path.join( server.dir, 'swapped' ) ) ).toBe( true );
			expect( existsSync( path.join( server.dir, 'flushed' ) ) ).toBe( true );
		} );
	} );
} );
