import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { FRAME_INSPECTOR_SCRIPT } from '../../packages/agent/protocol/inspector/page-script.ts';
import type { Plugin } from 'vite';

const HTML_TO_IMAGE = readFileSync(
	createRequire( import.meta.url ).resolve( 'html-to-image/dist/html-to-image.js' ),
	'utf8'
);

// Serves the inspector, and the library a site frame captures an area with, as
// external scripts: the design frame loads them under the desktop renderer's
// script-src 'self' policy, and a site frame's bridge from the app's origin.
const ASSETS = [
	{ name: 'frame-inspector.js', exportName: 'default', source: FRAME_INSPECTOR_SCRIPT },
	{ name: 'html-to-image.js', exportName: 'captureLibraryUrl', source: HTML_TO_IMAGE },
];

export function frameInspectorPlugin(): Plugin {
	const id = 'virtual:frame-inspector-url';
	let dev = false;
	return {
		name: 'studio-frame-inspector',
		configResolved( config ) {
			dev = config.command === 'serve';
		},
		resolveId( source ) {
			if ( source === id ) return '\0' + id;
		},
		load( source ) {
			if ( source !== '\0' + id ) return;
			return ASSETS.map( ( { name, exportName, source: code } ) => {
				const url = dev
					? JSON.stringify( `/studio-${ name }` )
					: `import.meta.ROLLUP_FILE_URL_${ this.emitFile( {
							type: 'asset',
							name,
							source: code,
					  } ) }`;
				return exportName === 'default'
					? `export default ${ url };`
					: `export const ${ exportName } = ${ url };`;
			} ).join( '\n' );
		},
		configureServer( server ) {
			for ( const { name, source: code } of ASSETS ) {
				server.middlewares.use( `/studio-${ name }`, ( _req, res ) => {
					res.setHeader( 'Content-Type', 'text/javascript' );
					res.end( code );
				} );
			}
		},
	};
}
