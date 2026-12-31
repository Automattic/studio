import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const studioRoot = path.resolve( import.meta.dirname, '..' );

function buildNativeBridge( {
	name,
	source,
	moduleName,
	frameworks,
	arch,
	outputPath,
}: {
	name: string;
	source: string;
	moduleName: string;
	frameworks: string[];
	arch: string;
	outputPath: string;
} ) {
	if ( process.platform !== 'darwin' ) {
		throw new Error( `Building the ${ name } bridge requires macOS and Xcode Command Line Tools.` );
	}
	if ( arch !== 'arm64' && arch !== 'x64' ) {
		throw new Error( `Unsupported ${ name } bridge architecture: ${ arch }` );
	}
	const require = createRequire( import.meta.url );
	const { include_dir: headers } = require( 'node-api-headers' ) as { include_dir: string };
	mkdirSync( path.dirname( outputPath ), { recursive: true } );
	execFileSync(
		'xcrun',
		[
			'clang++',
			'-std=c++17',
			'-fobjc-arc',
			'-fblocks',
			'-bundle',
			'-undefined',
			'dynamic_lookup',
			'-arch',
			arch === 'x64' ? 'x86_64' : arch,
			'-mmacosx-version-min=12.0',
			'-DNAPI_VERSION=8',
			`-DNODE_GYP_MODULE_NAME=${ moduleName }`,
			'-I',
			headers,
			...frameworks.flatMap( ( framework ) => [ '-framework', framework ] ),
			path.join( studioRoot, 'native', source ),
			'-o',
			outputPath,
		],
		{ stdio: 'inherit' }
	);
}

export function buildSpotlightNative( arch: string, outputPath: string ) {
	buildNativeBridge( {
		name: 'Spotlight',
		source: 'spotlight.mm',
		moduleName: 'studio_spotlight',
		frameworks: [ 'Foundation', 'CoreSpotlight' ],
		arch,
		outputPath,
	} );
}

export function buildNetworkPathNative( arch: string, outputPath: string ) {
	buildNativeBridge( {
		name: 'network path',
		source: 'network-path.mm',
		moduleName: 'studio_network_path',
		frameworks: [ 'Foundation', 'Network' ],
		arch,
		outputPath,
	} );
}

// A program of its own: macOS offers its speech model to Swift only. It runs on macOS 26 and later.
export function buildSystemSpeechNative( arch: string, outputPath: string ) {
	if ( arch !== 'arm64' && arch !== 'x64' ) {
		throw new Error( `Unsupported system speech architecture: ${ arch }` );
	}
	mkdirSync( path.dirname( outputPath ), { recursive: true } );
	execFileSync(
		'xcrun',
		[
			'swiftc',
			'-parse-as-library',
			'-O',
			'-target',
			`${ arch === 'x64' ? 'x86_64' : arch }-apple-macos26.0`,
			path.join( studioRoot, 'native', 'system-speech.swift' ),
			'-o',
			outputPath,
		],
		{ stdio: 'inherit' }
	);
}
