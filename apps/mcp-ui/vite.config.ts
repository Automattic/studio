import { resolve } from 'path';
import { defineConfig, type Plugin } from 'vite';

const __dirname = import.meta.dirname;

// The pages `studio mcp` serves, each its own build (`--mode`).
const PAGES = {
	library: {
		input: 'src/main.tsx',
		fileName: 'index.html',
		title: 'WordPress',
		body: '<div id="root"></div>',
	},
	'design-picker': {
		input: 'src/design-picker/main.ts',
		fileName: 'design-picker.html',
		title: 'Design options',
		body: '<body hidden><h1 id="question"></h1><img id="grid" alt="" hidden><main id="options"></main><footer><button id="other"><span>Show other options</span></button></footer>',
	},
};

// Hosts take a page as one HTML resource, so it is written here with the
// build's one script and one stylesheet inline.
const singlePage = ( {
	fileName,
	title,
	body,
}: ( typeof PAGES )[ keyof typeof PAGES ] ): Plugin => ( {
	name: 'single-page',
	apply: 'build',
	// After Vite's CSS plugin, which adds the stylesheet in this same hook.
	enforce: 'post',
	generateBundle( _options, bundle ) {
		const files = Object.values( bundle );
		const script = files.find( ( file ) => file.type === 'chunk' );
		const style = files.find( ( file ) => file.fileName.endsWith( '.css' ) );
		if ( files.length !== 2 || script?.type !== 'chunk' || style?.type !== 'asset' ) {
			throw new Error( 'Expected one script and one stylesheet.' );
		}
		delete bundle[ script.fileName ];
		delete bundle[ style.fileName ];
		const code = script.code.replace( /<\/script/gi, '<\\/script' );
		const [ open, content ] = body.startsWith( '<body' )
			? [ body.slice( 0, body.indexOf( '>' ) + 1 ), body.slice( body.indexOf( '>' ) + 1 ) ]
			: [ '<body>', body ];
		this.emitFile( {
			type: 'asset',
			fileName,
			source: `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${ title }</title><style>${ style.source }</style></head>${ open }${ content }<script type="module">${ code }</script></body></html>`,
		} );
	},
} );

export default defineConfig( ( { mode } ) => {
	const page = PAGES[ mode in PAGES ? ( mode as keyof typeof PAGES ) : 'library' ];
	return {
		plugins: [ singlePage( page ) ],
		resolve: {
			alias: { '@': resolve( __dirname, 'src' ) },
		},
		build: {
			outDir: 'dist',
			// One build per page, into the same folder.
			emptyOutDir: false,
			// Keeps light-dark(), which follows the host's theme through color-scheme.
			cssTarget: [ 'chrome123', 'firefox120', 'safari17.5' ],
			cssCodeSplit: false,
			rolldownOptions: {
				input: resolve( __dirname, page.input ),
				output: { codeSplitting: false },
			},
		},
	};
} );
