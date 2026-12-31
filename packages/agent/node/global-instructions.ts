import fs from 'fs';
import path from 'path';
import { readConfig, updateConfig } from '@studio/common/lib/config/store';
import { isErrnoException } from '@studio/common/lib/is-errno-exception';
import { isMultiplayerEnabled } from '@studio/common/lib/multiplayer';
import { getGlobalInstructionsPath } from '@studio/common/lib/well-known-paths';
import { getAboutYouPath, readOrganizationBots } from '@studio/common/sites/organization-bots';

// In Multiplayer mode the bots' WordPress keeps the instructions, once it's set up.
async function getInstructionsPath(): Promise< string > {
	const bots = isMultiplayerEnabled() ? await readOrganizationBots() : [];
	return bots.find( ( { rules } ) => rules )?.rules ?? getGlobalInstructionsPath();
}

export async function getGlobalInstructionsEnabled(): Promise< boolean > {
	return ( await readConfig() ).preferences.globalInstructionsEnabled !== false;
}

export async function setGlobalInstructionsEnabled( enabled: boolean ): Promise< void > {
	await updateConfig( ( { preferences } ) => {
		preferences.globalInstructionsEnabled = enabled;
	} );
}

/**
 * Read the user's global agent instructions for injection into the system prompt.
 * Returns `undefined` when they're switched off, or the file is missing, empty,
 * or unreadable — the agent must keep working without instructions.
 */
export async function readGlobalInstructions(): Promise< string | undefined > {
	if ( ! ( await getGlobalInstructionsEnabled() ) ) {
		return undefined;
	}
	let content: string;
	try {
		content = await fs.promises.readFile( await getInstructionsPath(), 'utf8' );
	} catch ( error ) {
		if ( ! isErrnoException( error ) || error.code !== 'ENOENT' ) {
			console.error( '[global-instructions] Failed to read instructions file:', error );
		}
		return undefined;
	}
	return content.trim() || undefined;
}

/**
 * Read the raw file content for editing surfaces (settings UI). Returns `null`
 * when the file doesn't exist; other read errors propagate so the UI can
 * surface them.
 */
export async function readGlobalInstructionsFile(): Promise< string | null > {
	try {
		return await fs.promises.readFile( await getInstructionsPath(), 'utf8' );
	} catch ( error ) {
		if ( isErrnoException( error ) && error.code === 'ENOENT' ) {
			return null;
		}
		throw error;
	}
}

export async function writeGlobalInstructions( content: string ): Promise< void > {
	const filePath = await getInstructionsPath();
	await fs.promises.mkdir( path.dirname( filePath ), { recursive: true } );
	await fs.promises.writeFile( filePath, content, 'utf8' );
}

/** What the user's bots know about them. `null` until the bots' WordPress is set up. */
export async function readAboutYou(): Promise< string | null > {
	const filePath = await getAboutYouPath();
	return filePath ? await fs.promises.readFile( filePath, 'utf8' ) : null;
}

export async function writeAboutYou( content: string ): Promise< void > {
	const filePath = await getAboutYouPath();
	if ( ! filePath ) {
		throw new Error( 'The bots aren’t set up yet.' );
	}
	await fs.promises.writeFile( filePath, content, 'utf8' );
}
