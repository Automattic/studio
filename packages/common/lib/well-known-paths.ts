import os from 'os';
import path from 'path';

export function getConfigDirectory(): string {
	if ( process.env.DEV_CONFIG_DIR ) {
		return process.env.DEV_CONFIG_DIR;
	}
	return path.join( os.homedir(), '.studio' );
}

// The process-manager daemon's files, logs and sockets.
export function getProcessManagerHome(): string {
	return process.env.STUDIO_PROCESS_MANAGER_HOME ?? path.join( getConfigDirectory(), 'daemon' );
}

export function getSessionsDirectory(): string {
	if ( process.env.E2E && process.env.E2E_APP_DATA_PATH ) {
		return path.join( process.env.E2E_APP_DATA_PATH, 'Studio', 'sessions' );
	}
	return path.join( getConfigDirectory(), 'sessions' );
}

export function getKnowledgeDirectory(): string {
	return path.join( getConfigDirectory(), 'knowledge' );
}

export function getGlobalInstructionsPath(): string {
	return path.join( getKnowledgeDirectory(), 'instructions.md' );
}

// The user's skills for all sites: `<name>/SKILL.md` folders.
export function getGlobalSkillsDirectory(): string {
	return path.join( getConfigDirectory(), 'skills' );
}

// Where a global skill waits while it is switched off.
export function getDisabledGlobalSkillsDirectory(): string {
	return path.join( getConfigDirectory(), 'disabled-skills' );
}

// The skills other agents on this computer keep for every project.
export function getAgentsSkillsDirectory(): string {
	return path.join( os.homedir(), '.agents', 'skills' );
}

export function getCertificatesPath(): string {
	return path.join( getConfigDirectory(), 'certificates' );
}

export function getServerFilesPath(): string {
	return path.join( getConfigDirectory(), 'server-files' );
}

export function getPhpBinaryRoot(): string {
	return path.join( getConfigDirectory(), 'php-bin' );
}

export function getMuPluginsPath(): string {
	return path.join( getConfigDirectory(), 'mu-plugins' );
}

export function getMuPluginSettingsPath(): string {
	return path.join( getMuPluginsPath(), 'settings.json' );
}

// In the mu-plugins directory, which the site servers' open_basedir already allows.
export function getAdminApiSecretPath(): string {
	return path.join( getMuPluginsPath(), 'admin-api-secret' );
}

// Each site's checkpoints, in a folder named for the site's id.
export function getCheckpointsDirectory(): string {
	return path.join( getConfigDirectory(), 'checkpoints' );
}

// Where a local site's bots keep their files, as its WordPress last said.
export function getSiteBotsPath( siteId: string ): string {
	return path.join( getConfigDirectory(), 'site-bots', `${ siteId }.json` );
}

export function getAiPayloadsPath(): string {
	return path.join( getConfigDirectory(), 'tmp', 'ai-payloads' );
}
