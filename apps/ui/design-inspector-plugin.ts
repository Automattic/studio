import { DESIGN_INSPECTOR_SCRIPT } from '../../packages/agent/protocol/inspector/page-script';
import type { Plugin } from 'vite';

// Serve the same inspector as an external script so the design frame can load it
// under the desktop renderer's script-src 'self' policy.
export function designInspectorPlugin(): Plugin {
	const id = 'virtual:design-inspector-url';
	const path = '/studio-design-inspector.js';
	let dev = false;
	return {
		name: 'studio-design-inspector',
		configResolved( config ) {
			dev = config.command === 'serve';
		},
		resolveId( source ) {
			if ( source === id ) return '\0' + id;
		},
		load( source ) {
			if ( source !== '\0' + id ) return;
			if ( dev ) return 'export default ' + JSON.stringify( path );
			const ref = this.emitFile( {
				type: 'asset',
				name: 'design-inspector.js',
				source: DESIGN_INSPECTOR_SCRIPT,
			} );
			return `export default import.meta.ROLLUP_FILE_URL_${ ref }`;
		},
		configureServer( server ) {
			server.middlewares.use( path, ( _req, res ) => {
				res.setHeader( 'Content-Type', 'text/javascript' );
				res.end( DESIGN_INSPECTOR_SCRIPT );
			} );
		},
	};
}
