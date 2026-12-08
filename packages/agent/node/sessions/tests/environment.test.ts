import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import {
	appendStudioEntry,
	createAiSession,
	loadAiSession,
} from '@studio/agent/node/sessions/store';
import { resolveActiveSiteFromEntries } from '@studio/agent/protocol/sessions/active-site';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';

describe( 'site.selected', () => {
	let rootDirectory: string | undefined;

	afterEach( async () => {
		if ( rootDirectory ) {
			await fs.rm( rootDirectory, { recursive: true, force: true } );
			rootDirectory = undefined;
		}
	} );

	it( 'summary names no remote site for a local selection', async () => {
		rootDirectory = await fs.mkdtemp( path.join( os.tmpdir(), 'studio-env-' ) );
		const summary = await createAiSession( rootDirectory, {
			site: { name: 'My Site', path: '/tmp/my-site' },
		} );
		expect( summary.selectedRemoteSiteId ).toBeUndefined();
	} );

	it( 'summary names the remote site the latest studio.site_selected selects', async () => {
		rootDirectory = await fs.mkdtemp( path.join( os.tmpdir(), 'studio-env-' ) );
		const created = await createAiSession( rootDirectory, {
			site: { name: 'My Site', path: '/tmp/my-site' },
		} );

		await appendStudioEntry( rootDirectory, created.id, 'studio.site_selected', {
			siteName: 'My Site',
			sitePath: '/tmp/my-site',
			remote: true,
			url: 'https://mysite.example',
			wpcomSiteId: 42,
		} );

		const { summary } = await loadAiSession( rootDirectory, created.id );
		expect( summary.selectedRemoteSiteId ).toBe( 'wpcom:42' );
		expect( summary.ownerSitePath ).toBeUndefined();
	} );

	it( 'resolver preserves owner name/path when flipping to live', () => {
		const entries: SessionEntry[] = [
			{
				type: 'custom',
				id: 'a',
				parentId: null,
				timestamp: '2026-04-20T10:00:00.000Z',
				customType: 'studio.site_selected',

				data: { siteName: 'My Site', sitePath: '/tmp/my-site' } as never,
			},
			{
				type: 'custom',
				id: 'b',
				parentId: 'a',
				timestamp: '2026-04-20T10:01:00.000Z',
				customType: 'studio.site_selected',

				data: {
					siteName: 'My Site',
					sitePath: '/tmp/my-site',
					siteId: 'site-1',
					remote: true,
					url: 'https://mysite.example',
					wpcomSiteId: 42,
				} as never,
			},
		];

		expect( resolveActiveSiteFromEntries( entries ) ).toEqual( {
			id: 'site-1',
			name: 'My Site',
			path: '/tmp/my-site',
			remote: true,
			url: 'https://mysite.example',
			wpcomSiteId: 42,
		} );
	} );

	it( 'resolver clears live endpoint info when flipping back to local', () => {
		const entries: SessionEntry[] = [
			{
				type: 'custom',
				id: 'a',
				parentId: null,
				timestamp: '2026-04-20T10:00:00.000Z',
				customType: 'studio.site_selected',

				data: {
					siteName: 'My Site',
					sitePath: '/tmp/my-site',
					remote: true,
					url: 'https://mysite.example',
					wpcomSiteId: 42,
				} as never,
			},
			{
				type: 'custom',
				id: 'b',
				parentId: 'a',
				timestamp: '2026-04-20T10:01:00.000Z',
				customType: 'studio.site_selected',

				data: { siteName: 'My Site', sitePath: '/tmp/my-site' } as never,
			},
		];

		expect( resolveActiveSiteFromEntries( entries ) ).toEqual( {
			name: 'My Site',
			path: '/tmp/my-site',
			remote: false,
			url: undefined,
			wpcomSiteId: undefined,
		} );
	} );
} );
