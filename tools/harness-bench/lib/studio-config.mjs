// A copy of the user's Studio config folder for one bench run, with the image
// provider picked, so Studio's generate_images draws with the same model as
// the CLIs' image tool on the Mac and on Modal alike. Studio's eval runner
// reads its providers from here (DEV_CONFIG_DIR) and copies them into the
// run's own config (isolateStudioConfig in apps/cli/ai/eval-runner.ts).
// The stored providers.selectedImage is what Studio's app sets
// (setImageProvider in packages/common/lib/ai-settings.ts); the CLI has no
// command for it.
import { mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function userStudioDir() {
	return process.env.DEV_CONFIG_DIR || path.join( os.homedir(), '.studio' );
}

export function withImageProvider( config, provider ) {
	if ( ! config.providers?.configs?.[ provider ] ) {
		throw new Error(
			`Studio has no ${ provider } provider connected, so it can't draw images with it. ` +
				`Connect it in Studio (an API key), or change "imageProvider" in bench.config.json.`
		);
	}
	return { ...config, providers: { ...config.providers, selectedImage: provider } };
}

// Returns the new folder. Everything but config.json is linked to the user's
// folder, as the eval runner links Studio's downloads.
export function pinnedStudioDir( provider, userDir = userStudioDir() ) {
	const config = JSON.parse( readFileSync( path.join( userDir, 'config.json' ), 'utf8' ) );
	const dir = mkdtempSync( path.join( os.tmpdir(), 'bench-studio-config-' ) );
	for ( const name of readdirSync( userDir ) ) {
		if ( name !== 'config.json' ) symlinkSync( path.join( userDir, name ), path.join( dir, name ) );
	}
	writeFileSync(
		path.join( dir, 'config.json' ),
		JSON.stringify( withImageProvider( config, provider ) ),
		{
			mode: 0o600,
		}
	);
	return dir;
}

// The OpenAI API key Studio's own OpenAI provider holds, for the CLIs' image
// tool when the shell has no OPENAI_API_KEY (the Mac), so both sides draw on
// the same account. Never printed.
export function studioOpenaiKey( userDir = userStudioDir() ) {
	try {
		const config = JSON.parse( readFileSync( path.join( userDir, 'config.json' ), 'utf8' ) );
		const openai = config.providers?.configs?.openai;
		return openai?.method === 'api-key' ? openai.apiKey ?? null : null;
	} catch {
		return null;
	}
}
