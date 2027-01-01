import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { copyVcRuntimeToSpeechEngine } from './speech-engine-vc-runtime.ts';

const RUNTIME = [ 'msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll' ];

let root;

function place( ...segments ) {
	const file = path.join( root, ...segments );
	mkdirSync( path.dirname( file ), { recursive: true } );
	writeFileSync( file, segments.at( -1 ) );
	return path.dirname( file );
}

beforeEach( () => {
	root = mkdtempSync( path.join( os.tmpdir(), 'studio-vc-runtime-' ) );
	for ( const file of [ 'php.exe', ...RUNTIME ] ) {
		place( 'php-bin', '8.4.29-studio-2', file );
	}
} );

afterEach( () => {
	rmSync( root, { recursive: true, force: true } );
} );

it( 'puts the runtime beside every copy of the Windows speech engine', () => {
	const app = place( 'app', '@transcribe-cpp', 'win32-x64-cpu-vulkan', 'transcribe.dll' );
	const nested = place(
		'cli',
		'@studio',
		'common',
		'node_modules',
		'@transcribe-cpp',
		'win32-x64-cpu-vulkan',
		'transcribe.dll'
	);
	const other = place( 'cli', 'koffi', 'koffi.node' );

	const folders = copyVcRuntimeToSpeechEngine( path.join( root, 'php-bin' ), [
		path.join( root, 'app' ),
		path.join( root, 'cli' ),
	] );

	expect( folders.toSorted() ).toEqual( [ app, nested ].toSorted() );
	for ( const folder of [ app, nested ] ) {
		for ( const file of RUNTIME ) {
			expect( readFileSync( path.join( folder, file ), 'utf8' ) ).toBe( file );
		}
	}
	expect( existsSync( path.join( other, 'msvcp140.dll' ) ) ).toBe( false );
} );

it( 'stops the build when the speech engine is not where it looks', () => {
	place( 'app', 'koffi', 'koffi.node' );
	expect( () =>
		copyVcRuntimeToSpeechEngine( path.join( root, 'php-bin' ), [ path.join( root, 'app' ) ] )
	).toThrow( /No speech engine/ );
} );

it( 'stops the build when the PHP package has no runtime to copy', () => {
	place( 'app', '@transcribe-cpp', 'win32-x64-cpu-vulkan', 'transcribe.dll' );
	rmSync( path.join( root, 'php-bin', '8.4.29-studio-2', 'msvcp140.dll' ) );
	expect( () =>
		copyVcRuntimeToSpeechEngine( path.join( root, 'php-bin' ), [ path.join( root, 'app' ) ] )
	).toThrow( /Visual C\+\+ runtime/ );
} );
