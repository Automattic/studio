import { createHash } from 'crypto';
import { existsSync, readFileSync } from 'fs';
import { resolve } from 'path';
import { transformWithOxc, type Plugin } from 'vite';
import { POST } from '../live/src/preview-theme-function';

const __dirname = import.meta.dirname;

// What Studio Cloud's browser app serves besides its own code: Studio's WP-CLI, which it uploads to
// a site's server under the name the Node agent gives it, and Studio's Blueprint runner. Its host
// doesn't serve a `.phar` file, so each is served as `.phar.bin`.
const WP_CLI = resolve( __dirname, '../../wp-files/wp-cli/wp-cli.phar' );
const BLUEPRINTS = resolve( __dirname, '../../wp-files/blueprints/blueprints.phar' );
const BASE = '/live-assets/';

export function liveAssetsPlugin(): Plugin {
	const files = new Map< string, string >();
	return {
		name: 'studio-live-assets',
		config() {
			// Each file under a name that carries the start of its hash.
			const asset = ( file: string, prefix: string ) => {
				if ( ! existsSync( file ) ) {
					throw new Error( `No file at ${ file }: run npm run postinstall.` );
				}
				const hash = createHash( 'sha256' ).update( readFileSync( file ) ).digest( 'hex' );
				const name = `${ prefix }-${ hash.slice( 0, 12 ) }.phar`;
				files.set( `${ name }.bin`, file );
				return { name, url: `${ BASE }${ name }.bin` };
			};
			return {
				define: {
					__STUDIO_LIVE_ASSETS__: JSON.stringify( {
						wpCli: asset( WP_CLI, 'wp-cli' ),
						blueprints: asset( BLUEPRINTS, 'blueprints' ),
					} ),
				},
			};
		},
		configureServer( server ) {
			server.middlewares.use( '/preview-theme', async ( req, res ) => {
				if ( req.method !== 'POST' ) {
					res.writeHead( 405 ).end();
					return;
				}
				const chunks = [];
				for await ( const chunk of req ) chunks.push( chunk );
				const response = await POST(
					new Request( 'http://localhost/preview-theme', {
						method: 'POST',
						headers: { authorization: req.headers.authorization ?? '' },
						body: Buffer.concat( chunks ),
					} )
				);
				res.writeHead( response.status, Object.fromEntries( response.headers ) );
				res.end( await response.text() );
			} );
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
		async generateBundle() {
			const handler = resolve( __dirname, '../live/src/preview-theme-function.ts' );
			const { code } = await transformWithOxc( readFileSync( handler, 'utf8' ), handler );
			this.emitFile( { type: 'asset', fileName: 'functions/preview-theme.js', source: code } );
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
