import { execFile } from 'node:child_process';

export interface MacApp {
	bundleId: string;
	name: string;
	path: string;
}

export interface MacApps {
	// The apps found among the bundle IDs asked for, wherever they are installed.
	apps: MacApp[];
	// Every app Launch Services lists as able to open web pages.
	browsers: MacApp[];
}

// Asks Launch Services, so apps are found outside /Applications too. A browser is
// an app that handles both `http` and `https` links and views HTML: apps that only
// catch sign-in redirects handle the schemes but not HTML.
const script = `
function run( argv ) {
	ObjC.import( 'AppKit' );
	ObjC.import( 'CoreServices' );
	var workspace = $.NSWorkspace.sharedWorkspace;
	function list( ref ) {
		return ref ? ObjC.deepUnwrap( ObjC.castRefToObject( ref ) ) || [] : [];
	}
	function describe( id ) {
		var url = workspace.URLForApplicationWithBundleIdentifier( id );
		if ( ! url || url.isNil() ) return null;
		var bundle = $.NSBundle.bundleWithURL( url );
		var name = bundle.isNil()
			? ''
			: ObjC.unwrap( bundle.objectForInfoDictionaryKey( 'CFBundleDisplayName' ) ) ||
				ObjC.unwrap( bundle.objectForInfoDictionaryKey( 'CFBundleName' ) ) ||
				'';
		return { bundleId: id, name: name, path: ObjC.unwrap( url.path ) };
	}
	var http = list( $.LSCopyAllHandlersForURLScheme( $( 'http' ) ) );
	var html = list( $.LSCopyAllRoleHandlersForContentType( $( 'public.html' ), $.kLSRolesViewer ) );
	var browsers = list( $.LSCopyAllHandlersForURLScheme( $( 'https' ) ) ).filter( function ( id ) {
		return http.indexOf( id ) >= 0 && html.indexOf( id ) >= 0;
	} );
	return JSON.stringify( {
		apps: JSON.parse( argv[ 0 ] ).map( describe ).filter( Boolean ),
		browsers: browsers.map( describe ).filter( Boolean ),
	} );
}
`;

// Copies apps keep for their own use, such as test browsers in caches and helper
// apps inside another app, aren't apps the user installed.
function isUserApp( app: MacApp ): boolean {
	return (
		! /\/Library\/Caches\/|\/node_modules\//.test( app.path ) &&
		! /\.app\/Contents\//.test( app.path )
	);
}

function parseApps( value: unknown ): MacApp[] {
	if ( ! Array.isArray( value ) ) {
		return [];
	}
	return value.filter(
		( app ): app is MacApp =>
			!! app &&
			typeof app.bundleId === 'string' &&
			typeof app.name === 'string' &&
			typeof app.path === 'string'
	);
}

export function parseMacApps( output: string ): MacApps {
	const result: unknown = JSON.parse( output );
	if ( ! result || typeof result !== 'object' ) {
		return { apps: [], browsers: [] };
	}
	return {
		apps: parseApps( ( result as { apps?: unknown } ).apps ),
		browsers: parseApps( ( result as { browsers?: unknown } ).browsers ).filter( isUserApp ),
	};
}

export async function readMacApps( bundleIds: string[] ): Promise< MacApps > {
	const output = await new Promise< string >( ( resolve, reject ) => {
		execFile(
			'/usr/bin/osascript',
			[ '-l', 'JavaScript', '-e', script, JSON.stringify( bundleIds ) ],
			{ encoding: 'utf8', timeout: 5000 },
			( error, stdout ) => ( error ? reject( error ) : resolve( stdout ) )
		);
	} );
	return parseMacApps( output );
}
