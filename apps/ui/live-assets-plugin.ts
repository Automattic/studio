import { createHash } from 'crypto';
import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';
import type { Plugin } from 'vite';

const __dirname = import.meta.dirname;

// What Studio Cloud's browser app serves besides its own code: Studio's WP-CLI, which it uploads to
// a site's server under the name the Node agent gives it, and the archive new sites start from
// (`npm -w @studio/live run build:starter`).
const WP_CLI = resolve( __dirname, '../../wp-files/wp-cli/wp-cli.phar' );
const STARTER = resolve( __dirname, '../live/assets/starter.zip' );
const BASE = '/live-assets/';

export function liveAssetsPlugin(): Plugin {
	const files = new Map< string, string >();
	let wpCliName = '';
	return {
		name: 'studio-live-assets',
		config() {
			if ( ! existsSync( WP_CLI ) ) {
				throw new Error( `No WP-CLI at ${ WP_CLI }: run npm run postinstall.` );
			}
			const hash = createHash( 'sha256' ).update( readFileSync( WP_CLI ) ).digest( 'hex' );
			wpCliName = `wp-cli-${ hash.slice( 0, 12 ) }.phar`;
			files.set( wpCliName, WP_CLI );
			if ( existsSync( STARTER ) ) {
				files.set( 'starter.zip', STARTER );
			}
			return {
				define: {
					__STUDIO_LIVE_ASSETS__: JSON.stringify( {
						wpCli: { name: wpCliName, url: `${ BASE }${ wpCliName }` },
						starter: files.has( 'starter.zip' ) ? `${ BASE }starter.zip` : null,
					} ),
				},
			};
		},
		configureServer( server ) {
			server.middlewares.use( ( req, res, next ) => {
				const file = req.url?.startsWith( BASE )
					? files.get( req.url.slice( BASE.length ).split( '?' )[ 0 ] )
					: undefined;
				if ( ! file ) {
					next();
					return;
				}
				res.setHeader( 'Content-Type', 'application/octet-stream' );
				res.end( readFileSync( file ) );
			} );
		},
		generateBundle() {
			for ( const [ name, file ] of files ) {
				this.emitFile( {
					type: 'asset',
					fileName: `${ BASE.slice( 1 ) }${ name }`,
					source: readFileSync( file ),
				} );
			}
		},
	};
}
