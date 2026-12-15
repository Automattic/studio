import { describe, expect, it } from 'vitest';
import { getFileToolPrompt } from '@studio/agent/node/file-tool-prompts';

describe( 'getFileToolPrompt', () => {
	it( 'documents the pi-backed tools under their Studio names', () => {
		expect( getFileToolPrompt( 'Edit' )?.promptSnippet ).toContain(
			'several disjoint edits in one call'
		);
		expect( getFileToolPrompt( 'Grep' ) ).toMatchObject( {
			promptSnippet: 'Search file contents for patterns (respects .gitignore)',
			annotations: { readOnlyHint: true },
		} );
		expect( getFileToolPrompt( 'Edit' )?.annotations ).toBeUndefined();
		expect( getFileToolPrompt( 'wp_cli' ) ).toBeUndefined();
	} );
} );
