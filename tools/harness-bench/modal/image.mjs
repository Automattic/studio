// The container images trials run in: one per Studio commit, published on
// Modal under a name made of that commit and of everything else the image
// holds (CLI versions, the bench's dependencies), so a change to any of them
// makes a new image and an old job's image stays as it was. The bench's own
// code is not in the image: each sandbox gets a fresh copy, so editing it needs
// no rebuild.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { ROOT } from '../lib/config.mjs';

export const STUDIO_DIR = '/studio';
export const DEPS_DIR = '/opt/bench-deps';
const BROWSERS_DIR = '/ms-playwright';

const quote = ( value ) => `'${ String( value ).replace( /'/g, `'\\''` ) }'`;

// The bench's own runtime dependencies, as package.json lists them.
function benchDependencies( root = ROOT ) {
	const { dependencies } = JSON.parse( readFileSync( path.join( root, 'package.json' ), 'utf8' ) );
	// The picker runs on the launching computer only.
	const { '@inquirer/prompts': _picker, ...rest } = dependencies;
	return rest;
}

function imageCommands( modal, sha, deps = benchDependencies() ) {
	const v = modal.versions;
	const studio = `node ${ STUDIO_DIR }/apps/cli/dist/cli/main.mjs`;
	const depList = Object.entries( deps ).map( ( [ name, range ] ) =>
		quote( `${ name }@${ range }` )
	);
	const commands = [
		'RUN apt-get update && apt-get install -y --no-install-recommends ' +
			'ca-certificates curl git openssl procps unzip xz-utils && rm -rf /var/lib/apt/lists/*',
		// IS_SANDBOX: Claude Code refuses bypassPermissions as root unless told it is in a sandbox.
		'ENV CI=1 ELECTRON_SKIP_BINARY_DOWNLOAD=1 IS_SANDBOX=1 ' +
			`PLAYWRIGHT_BROWSERS_PATH=${ BROWSERS_DIR }`,
		// npm skips install scripts unless allowed; Claude Code's native binary needs its own.
		`RUN npm install -g --no-audit --no-fund @anthropic-ai/claude-code@${ v.claudeCode } ` +
			`@openai/codex@${ v.codex } --allow-scripts=@anthropic-ai/claude-code ` +
			'&& claude --version && codex --version',
		// The bench's dependencies, linked into each sandbox's copy of the bench.
		`RUN mkdir -p ${ DEPS_DIR } && cd ${ DEPS_DIR } && npm init -y > /dev/null && ` +
			`npm install --no-audit --no-fund ${ depList.join( ' ' ) }`,
		// Chromium for Lighthouse, load times and screenshots, with the system libraries it needs.
		`RUN cd ${ DEPS_DIR } && npx playwright install --with-deps chromium`,
		// Studio at the commit the trials use.
		`RUN git init -q ${ STUDIO_DIR } && cd ${ STUDIO_DIR } && ` +
			`git remote add origin ${ quote( modal.studioRepo ) } && ` +
			`git fetch -q --depth 1 origin ${ sha } && git checkout -q FETCH_HEAD`,
		// cli:build:mcp-ui also builds the pages `studio mcp` serves; older versions only have cli:build.
		`RUN cd ${ STUDIO_DIR } && npm ci --no-audit --no-fund && ` +
			'( npm run | grep -q "cli:build:mcp-ui" && npm run cli:build:mcp-ui || npm run cli:build ) && ' +
			'test -f apps/cli/dist/cli/eval-runner.mjs',
		// The Chromium of Studio's own Playwright, for validate_blocks and take_screenshot.
		`RUN cd ${ STUDIO_DIR } && npx --no-install playwright install chromium`,
		// Unpacks WordPress and PHP into ~/.studio once, so trials don't each download them.
		`RUN cd /tmp && ${ studio } site create --path /tmp/warm-up --name 'Warm up' ` +
			'--no-start --skip-browser --avoid-telemetry && ' +
			`( ls -A /root/.studio/php-bin 2> /dev/null | grep -q . || ` +
			`( ${ studio } site start --path /tmp/warm-up --skip-browser --avoid-telemetry && ` +
			`${ studio } site stop --path /tmp/warm-up --avoid-telemetry ) ) && ` +
			`${ studio } site delete --path /tmp/warm-up --files --avoid-telemetry && ` +
			'ls -A /root/.studio/php-bin | grep -q .',
	];
	if ( modal.agyInstall ) commands.push( `RUN ${ modal.agyInstall } && agy --version` );
	return commands;
}

// harness-bench-<commit>-<hash of the rest>.
function imageNameFor( modal, sha, deps = benchDependencies() ) {
	const recipe = JSON.stringify( {
		base: modal.baseImage,
		commands: imageCommands( modal, sha, deps ),
	} );
	const hash = createHash( 'sha256' ).update( recipe ).digest( 'hex' ).slice( 0, 8 );
	return `${ modal.imageName }-${ sha.slice( 0, 12 ) }-${ hash }`;
}

async function imageExists( client, name ) {
	try {
		await client.images.fromName( name );
		return true;
	} catch {
		return false;
	}
}

async function buildImage( client, config, sha, log = console.log ) {
	const modal = config.modal;
	const name = imageNameFor( modal, sha );
	const app = await client.apps.fromName( modal.appName, { createIfMissing: true } );
	log(
		`Building ${ name } (Studio ${ sha.slice(
			0,
			8
		) }) on Modal. The first build takes about 15 minutes.`
	);
	const built = await client.images
		.fromRegistry( modal.baseImage )
		.dockerfileCommands( imageCommands( modal, sha ) )
		.build( app );
	await built.publish( name );
	log( `Published ${ name }.` );
	return name;
}

// The image name for each Studio commit, building the ones Modal lacks.
export async function ensureImages(
	client,
	config,
	shas,
	{ build = true, log = console.log } = {}
) {
	const names = {};
	for ( const sha of new Set( shas ) ) {
		const name = imageNameFor( config.modal, sha );
		if ( ! ( await imageExists( client, name ) ) ) {
			if ( ! build )
				throw new Error( `No image for Studio ${ sha.slice( 0, 8 ) } yet (${ name }).` );
			await buildImage( client, config, sha, log );
		}
		names[ sha ] = name;
	}
	return names;
}
