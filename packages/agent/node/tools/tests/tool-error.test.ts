import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { expect, it } from 'vitest';
import { ToolError } from '@studio/agent/core/tools/tool-error';

it( 'keeps the error a tool caught as its cause', () => {
	const bug = new TypeError( 'bug' );

	expect( new ToolError( 'Failed to list sites: bug', bug ).cause ).toBe( bug );
} );

// A plain `Error` around a caught one drops it, and a bug behind it is then never reported.
it( 'is what every tool throws around an error it caught', () => {
	const dropsCause = [ '..', '../../../core/tools' ]
		.map( ( directory ) => path.join( import.meta.dirname, directory ) )
		.flatMap( ( directory ) =>
			readdirSync( directory )
				.filter( ( file ) => file.endsWith( '.ts' ) && ! file.endsWith( '.test.ts' ) )
				.filter( ( file ) =>
					/catch \( \w+ \) \{\s*throw new Error\(/.test(
						readFileSync( path.join( directory, file ), 'utf8' )
					)
				)
		);

	expect( dropsCause ).toEqual( [] );
} );
