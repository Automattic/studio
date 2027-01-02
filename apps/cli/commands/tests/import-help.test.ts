import { describe, expect, it } from 'vitest';
import yargs from 'yargs';
import { registerCommand } from '../import.command';

describe( 'studio import --help', () => {
	it( 'documents that database dumps belong in sql/', async () => {
		const parser = registerCommand(
			yargs( [ 'import', '--help' ] )
				.option( 'path', { type: 'string', default: process.cwd() } )
				.exitProcess( false )
				.help()
				.showHelpOnFail( false )
		);

		const help = await parser.getHelp();

		expect( help ).toContain( 'sql/' );
		expect( help ).toContain( 'wp-content/' );
		expect( help ).toContain( 'Place .sql files inside sql/' );
		expect( help ).toContain( 'A .sql file at the archive root is not imported.' );
	} );
} );
