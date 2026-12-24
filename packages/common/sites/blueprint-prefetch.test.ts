import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import { describe, expect, it } from 'vitest';
import { prefetchBlueprintPackages } from '@studio/common/sites/blueprint-prefetch';
import type { ExecuteCliCommand } from '@studio/common/lib/cli-process';

describe( 'prefetchBlueprintPackages', () => {
	it.each( [ 'success', 'failure', 'error' ] )(
		'hands the Blueprint to the CLI as a file, and removes it after a %s',
		async ( outcome ) => {
			const emitter = new EventEmitter();
			let args: string[] = [];
			const execute = ( ( commandArgs: string[] ) => {
				args = commandArgs;
				return [ emitter, {} ];
			} ) as unknown as ExecuteCliCommand;

			prefetchBlueprintPackages( execute, { plugins: [ 'forms' ] } );

			expect( args.slice( 0, 2 ) ).toEqual( [ 'blueprint', 'prefetch' ] );
			expect( JSON.parse( fs.readFileSync( args[ 2 ], 'utf8' ) ) ).toEqual( {
				plugins: [ 'forms' ],
			} );

			emitter.emit( outcome, { error: new Error( 'failed' ) } );
			await expect.poll( () => fs.existsSync( args[ 2 ] ) ).toBe( false );
		}
	);
} );
