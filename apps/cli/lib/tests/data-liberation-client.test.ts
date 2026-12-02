import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { liberateWebsite } from '../data-liberation-client';

// An injected CLI skips the browser check; this proves no test here can reach it.
vi.mock( '@studio/agent/node/browser-utils', () => ( {
	ensurePlaywrightChromiumInstalled: vi.fn( () => {
		throw new Error( 'the browser check must not run with an injected CLI' );
	} ),
} ) );

const roots: string[] = [];

function tempRoot(): string {
	const root = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-liberation-' ) );
	roots.push( root );
	return root;
}

// A stand-in for the release's `data-liberation` bin: it records its arguments, writes `stderr`
// lines, prints `stdout` and exits with `exitCode`.
function fakeCli( {
	stdout = '',
	stderr = [],
	exitCode = 0,
}: {
	stdout?: unknown;
	stderr?: string[];
	exitCode?: number;
} ) {
	const root = tempRoot();
	const bin = path.join( root, 'cli.mjs' );
	const argsFile = path.join( root, 'args.json' );
	fs.writeFileSync(
		bin,
		`import fs from 'node:fs';
fs.writeFileSync( ${ JSON.stringify( argsFile ) }, JSON.stringify( process.argv.slice( 2 ) ) );
for ( const line of ${ JSON.stringify( stderr ) } ) process.stderr.write( line + '\\n' );
process.stdout.write( ${ JSON.stringify( stdout ? `${ JSON.stringify( stdout ) }\n` : '' ) } );
process.exitCode = ${ exitCode };
`
	);
	return {
		loadCli: async () => ( {
			version: '9.9.9',
			packageUrl: 'https://example.com/data-liberation-9.9.9.tgz',
			bin,
		} ),
		args: () => JSON.parse( fs.readFileSync( argsFile, 'utf8' ) ) as string[],
	};
}

const captureResult = ( outputBase: string, overrides: Record< string, unknown > = {} ) => ( {
	outputDir: path.join( outputBase, 'example.com' ),
	websiteDir: path.join( outputBase, 'example.com', 'website' ),
	receipt: path.join( outputBase, 'example.com', 'capture-receipt.json' ),
	complete: true,
	entrypointCaptured: true,
	missingRoutes: [],
	routesDiscovered: 3,
	routesCaptured: 3,
	routesSkipped: 0,
	routesFailed: 0,
	...overrides,
} );

afterEach( () => {
	for ( const root of roots.splice( 0 ) ) {
		fs.rmSync( root, { recursive: true, force: true } );
	}
} );

describe( 'liberateWebsite', () => {
	it( 'runs the release CLI and returns the capture root it reports', async () => {
		const outputBase = tempRoot();
		const cli = fakeCli( {
			stdout: captureResult( outputBase ),
			stderr: [
				'Liberating https://example.com/',
				'{"phase":"discovering"}',
				'{"phase":"capturing","current":2,"total":3,"url":"https://example.com/about","unit":"routes"}',
			],
		} );
		const progress: string[] = [];

		const liberated = await liberateWebsite( 'https://example.com/', outputBase, {
			loadCli: cli.loadCli,
			onProgress: ( message ) => progress.push( message ),
		} );

		expect( cli.args() ).toEqual( [
			'https://example.com/',
			'--output',
			outputBase,
			'--defer-reference',
			'--json',
			'--progress=json',
		] );
		expect( liberated ).toEqual(
			expect.objectContaining( {
				captureRoot: path.join( outputBase, 'example.com' ),
				missingRoutes: [],
			} )
		);
		expect( progress ).toEqual( [
			'Data Liberation 9.9.9',
			'[liberate] discovering',
			'[liberate] 2/3 https://example.com/about',
		] );
		expect( liberated.compareCommand( 'http://localhost:8881' ) ).toBe(
			`npx --yes --package=https://example.com/data-liberation-9.9.9.tgz data-liberation compare ${ JSON.stringify(
				path.join( outputBase, 'example.com' )
			) } --candidate http://localhost:8881`
		);
	} );

	it( 'reports the entry route Data Liberation could not capture', async () => {
		const cli = fakeCli( {
			exitCode: 1,
			stderr: [
				'{"phase":"capturing","current":1,"total":3}',
				JSON.stringify( {
					error: 'The entrypoint was not captured.',
					code: 'entrypoint_not_captured',
					evidence: { sourceUrl: 'https://example.com/' },
				} ),
			],
		} );

		await expect(
			liberateWebsite( 'https://example.com/', tempRoot(), { loadCli: cli.loadCli } )
		).rejects.toThrow( 'Data Liberation could not capture the entry route https://example.com/' );
	} );

	it( 'refuses a successful run without a capture result', async () => {
		const cli = fakeCli( { stdout: { outputDir: '/tmp/capture' } } );

		await expect(
			liberateWebsite( 'https://example.com/', tempRoot(), { loadCli: cli.loadCli } )
		).rejects.toThrow( 'Data Liberation did not return a capture result.' );
	} );

	it( 'rejects non-HTTP sources before loading the CLI', async () => {
		const loadCli = vi.fn();

		await expect(
			liberateWebsite( 'file:///etc/passwd', tempRoot(), { loadCli } )
		).rejects.toThrow( 'Source URLs must use HTTP or HTTPS.' );
		expect( loadCli ).not.toHaveBeenCalled();
	} );
} );
