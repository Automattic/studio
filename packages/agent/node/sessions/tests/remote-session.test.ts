import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readSessionMetadata } from '@studio/common/lib/session-metadata';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SessionEntry } from '@earendil-works/pi-coding-agent';
import {
	createHydratedAiSession,
	setSessionSiteAgent,
	setSessionSiteAgentModel,
} from '@studio/agent/node/sessions/manage';
import { loadAiSession } from '@studio/agent/node/sessions/store';
import {
	getSessionSiteAgent,
	resolveActiveSiteFromEntries,
} from '@studio/agent/protocol/sessions/active-site';

describe( 'createHydratedAiSession with a remote site', () => {
	let root: string;

	beforeEach( () => {
		root = mkdtempSync( path.join( os.tmpdir(), 'studio-remote-session-' ) );
		process.env.DEV_CONFIG_DIR = root;
	} );

	afterEach( () => {
		delete process.env.DEV_CONFIG_DIR;
		rmSync( root, { recursive: true, force: true } );
	} );

	it( 'places the chat on the remote site and works on it', async () => {
		const summary = await createHydratedAiSession( root, {
			remoteSite: { id: 'wpcom:42', name: 'Live', url: 'https://live.example' },
		} );

		expect( summary ).toMatchObject( { ownerSiteId: 'wpcom:42', ownerSiteName: 'Live' } );
		await expect( readSessionMetadata( summary.id ) ).resolves.toEqual( {
			placement: {
				kind: 'remote',
				siteId: 'wpcom:42',
				siteName: 'Live',
				url: 'https://live.example',
			},
		} );
		const { entries } = await loadAiSession( root, summary.id );
		expect( resolveActiveSiteFromEntries( entries ) ).toMatchObject( {
			name: 'Live',
			remoteSite: 'wpcom:42',
			url: 'https://live.example',
		} );
	} );

	it( 'works on a site of any provider', async () => {
		const summary = await createHydratedAiSession( root, {
			remoteSite: { id: 'ssh:me@host:/srv', name: 'Server', url: 'https://server.example' },
		} );

		const { entries } = await loadAiSession( root, summary.id );
		expect( resolveActiveSiteFromEntries( entries ) ).toMatchObject( {
			remoteSite: 'ssh:me@host:/srv',
		} );
	} );

	it.each( [ undefined, { agentId: 'site-agent' }, { agentId: 'editor', model: 'fast' } ] )(
		'records the site agent selection %j',
		async ( siteAgent ) => {
			const site = { id: 'wpcom:42', name: 'Live', url: 'https://live.example' };
			const summary = await createHydratedAiSession( root, { remoteSite: { ...site, siteAgent } } );
			const { entries } = await loadAiSession( root, summary.id );
			expect( getSessionSiteAgent( entries, site.id ) ).toEqual(
				siteAgent && { siteId: site.id, ...siteAgent }
			);
		}
	);

	it( 'appends a new site agent selection to the same chat', async () => {
		const site = { id: 'wpcom:42', name: 'Live', url: 'https://live.example' };
		const summary = await createHydratedAiSession( root, {
			remoteSite: {
				...site,
				siteAgent: { agentId: 'editor', model: 'strong' },
			},
		} );
		await setSessionSiteAgent( root, summary.id, { agentId: 'reviewer' } );
		const { entries } = await loadAiSession( root, summary.id );
		expect( getSessionSiteAgent( entries, site.id ) ).toEqual( {
			siteId: site.id,
			agentId: 'reviewer',
		} );
		expect(
			entries.filter(
				( entry ) => entry.type === 'custom' && entry.customType === 'studio.site_agent'
			)
		).toHaveLength( 2 );
	} );

	it( 'hands a chat between Studio and site agents, latest choice first', async () => {
		const site = { id: 'wpcom:42', name: 'Live', url: 'https://live.example' };
		const summary = await createHydratedAiSession( root, { remoteSite: site } );
		const current = async () =>
			getSessionSiteAgent( ( await loadAiSession( root, summary.id ) ).entries, site.id );
		expect( await current() ).toBeUndefined();
		await setSessionSiteAgent( root, summary.id, { agentId: 'reviewer' } );
		expect( await current() ).toMatchObject( { agentId: 'reviewer' } );
		await setSessionSiteAgent( root, summary.id, { studio: true } );
		expect( await current() ).toBeUndefined();
		await setSessionSiteAgent( root, summary.id, { agentId: 'editor' } );
		expect( await current() ).toMatchObject( { agentId: 'editor' } );
	} );

	it( 'reads an early WordPress.com selection without an agent as the site agent', () => {
		const legacy = {
			type: 'custom',
			id: 'legacy',
			parentId: null,
			timestamp: '',
			customType: 'studio.site_agent',
			data: { siteId: 'wpcom:42' },
		} as unknown as SessionEntry;
		expect( getSessionSiteAgent( [ legacy ], 'wpcom:42' ) ).toMatchObject( {
			agentId: 'site-agent',
		} );
	} );

	it( 'switches the site agent model from the next turn', async () => {
		const site = { id: 'wpcom:42', name: 'Live', url: 'https://live.example' };
		const summary = await createHydratedAiSession( root, {
			remoteSite: { ...site, siteAgent: { agentId: 'site-agent', model: 'strong' } },
		} );
		await setSessionSiteAgentModel( root, summary.id, 'fast' );
		const { entries } = await loadAiSession( root, summary.id );
		expect( getSessionSiteAgent( entries, site.id ) ).toEqual( {
			siteId: site.id,
			agentId: 'site-agent',
			model: 'fast',
		} );
	} );
} );
