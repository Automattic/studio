import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	readAboutYou,
	readGlobalInstructions,
	setGlobalInstructionsEnabled,
	readGlobalInstructionsFile,
	writeAboutYou,
	writeGlobalInstructions,
} from '@studio/agent/node/global-instructions';
import { saveOrganizationBots } from '@studio/common/sites/organization-bots';

describe( 'global-instructions', () => {
	let configDir: string;
	let previousDevConfigDir: string | undefined;

	beforeEach( () => {
		configDir = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-global-instructions-' ) );
		previousDevConfigDir = process.env.DEV_CONFIG_DIR;
		process.env.DEV_CONFIG_DIR = configDir;
	} );

	afterEach( () => {
		if ( previousDevConfigDir === undefined ) {
			delete process.env.DEV_CONFIG_DIR;
		} else {
			process.env.DEV_CONFIG_DIR = previousDevConfigDir;
		}
		fs.rmSync( configDir, { recursive: true, force: true } );
	} );

	it( 'returns undefined when the instructions file does not exist', async () => {
		expect( await readGlobalInstructions() ).toBeUndefined();
	} );

	it( 'returns undefined when the instructions file is empty or whitespace', async () => {
		await writeGlobalInstructions( '  \n\t\n' );
		expect( await readGlobalInstructions() ).toBeUndefined();
	} );

	it( 'round-trips written instructions, trimmed for the prompt', async () => {
		await writeGlobalInstructions( '\nAlways answer in French.\n' );
		expect( await readGlobalInstructions() ).toBe( 'Always answer in French.' );
	} );

	it( 'leaves the instructions out of the prompt while they are switched off', async () => {
		await writeGlobalInstructions( 'Always answer in French.' );
		await setGlobalInstructionsEnabled( false );
		expect( await readGlobalInstructions() ).toBeUndefined();
		expect( await readGlobalInstructionsFile() ).toBe( 'Always answer in French.' );
	} );

	it( 'reads the raw file content for editing, preserving whitespace', async () => {
		await writeGlobalInstructions( '\n# Notes\n' );
		expect( await readGlobalInstructionsFile() ).toBe( '\n# Notes\n' );
	} );

	it( 'returns null for editing when the file does not exist', async () => {
		expect( await readGlobalInstructionsFile() ).toBeNull();
	} );

	it( 'uses the bots’ rules in Multiplayer mode, also once they are cleared', async () => {
		await writeGlobalInstructions( 'Always answer in French.' );
		const rules = path.join( configDir, 'organization', 'shared', 'RULES.md' );
		vi.stubEnv( 'STUDIO_MULTIPLAYER', '1' );
		try {
			// Before the bots' WordPress is set up.
			expect( await readGlobalInstructions() ).toBe( 'Always answer in French.' );
			fs.mkdirSync( path.join( configDir, 'organization' ) );
			await saveOrganizationBots( [
				{ id: 'studio', name: 'WordPress Studio', files: [], rules },
			] );
			await writeGlobalInstructions( 'Ask before publishing.' );
			expect( fs.readFileSync( rules, 'utf8' ) ).toBe( 'Ask before publishing.' );
			expect( await readGlobalInstructions() ).toBe( 'Ask before publishing.' );
			await writeGlobalInstructions( '' );
			expect( await readGlobalInstructions() ).toBeUndefined();
		} finally {
			vi.unstubAllEnvs();
		}
		expect( await readGlobalInstructions() ).toBe( 'Always answer in French.' );
	} );

	it( 'edits what the bots know about the user, once their WordPress is set up', async () => {
		vi.stubEnv( 'STUDIO_MULTIPLAYER', '1' );
		try {
			expect( await readAboutYou() ).toBeNull();
			await expect( writeAboutYou( 'Bakes bread.' ) ).rejects.toThrow();
			const file = path.join( configDir, 'USER.md' );
			fs.mkdirSync( path.join( configDir, 'organization' ) );
			await saveOrganizationBots( [
				{
					id: 'studio',
					name: 'WordPress Studio',
					files: [ { filename: 'USER.md', layer: 'user', path: file } ],
				},
			] );
			await writeAboutYou( 'Bakes bread.' );
			expect( await readAboutYou() ).toBe( 'Bakes bread.' );
		} finally {
			vi.unstubAllEnvs();
		}
	} );
} );
