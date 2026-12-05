import { RuleTester } from 'eslint';
import { describe } from 'vitest';
import rule from '../src/rules/no-bare-windows-executables';

const tester = new RuleTester();

describe( 'no-bare-windows-executables', () => {
	tester.run( 'no-bare-windows-executables', rule, {
		valid: [
			"spawn( getWindowsSystemExecutable( 'cmd.exe' ), [] )",
			"execFile( 'C:\\\\Windows\\\\System32\\\\attrib.exe', [] )",
			"spawn( 'xdg-open', [] )",
		],
		invalid: [
			"execFile( 'attrib', [] )",
			"execFileAsync( 'cmd.exe', [] )",
			"spawn( 'PowerShell', [] )",
			"spawnSync( 'taskkill', [] )",
			"childProcess.execFile( 'rundll32.exe', [] )",
			"readCommand( 'reg.exe', [] )",
			"execFile( 'explorer', [] )",
		].map( ( code ) => ( { code, errors: [ { messageId: 'absolutePath' } ] } ) ),
	} );
} );
