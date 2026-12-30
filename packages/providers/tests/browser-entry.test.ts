// @vitest-environment node
import path from 'node:path';
import { build } from 'esbuild';
import { expect, it } from 'vitest';

const NODE_BUILTIN =
	/^(node:.*|fs|path|os|child_process|crypto|stream|net|http|https|url|module|timers\/promises)$/;

it( 'the WordPress.com browser entry bundles for a browser without anything of Node’s', async () => {
	const root = path.resolve( import.meta.dirname, '..' );
	const found: string[] = [];
	await build( {
		entryPoints: [ path.join( root, 'wpcom/browser.ts' ) ],
		bundle: true,
		write: false,
		format: 'esm',
		platform: 'browser',
		logLevel: 'silent',
		plugins: [
			{
				name: 'node-builtins',
				setup( bundle ) {
					bundle.onResolve( { filter: NODE_BUILTIN }, async ( args ) => {
						if ( args.pluginData?.resolving ) {
							return undefined;
						}
						// A package may swap a builtin for its browser build; Studio's own files may not.
						const resolved = args.importer.includes( 'node_modules' )
							? await bundle.resolve( args.path, {
									importer: args.importer,
									resolveDir: args.resolveDir,
									kind: args.kind,
									pluginData: { resolving: true },
							  } )
							: undefined;
						if ( resolved && ! resolved.errors.length ) {
							return resolved;
						}
						found.push( `${ args.path } in ${ path.relative( root, args.importer ) }` );
						return { path: args.path, external: true };
					} );
				},
			},
		],
	} );
	expect( found ).toEqual( [] );
}, 30_000 );
