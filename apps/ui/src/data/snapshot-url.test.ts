import { describe, expect, it } from 'vitest';
import { getSnapshotUrl } from './snapshot-url';
import type { Snapshot } from '@/data/core';

const preview: Snapshot = {
	url: 'humble-duck-engineer.wpcomstaging.com',
	atomicSiteId: 258287853,
	localSiteId: 'local',
	date: 0,
	shareUrl: 'https://humble-duck-engineer.wpcomstaging.com/?share=abc',
};

describe( 'getSnapshotUrl', () => {
	it( 'opens the preview itself through its preview link', () => {
		expect( getSnapshotUrl( preview ) ).toBe( preview.shareUrl );
	} );

	it( 'opens a public Jurassic Ninja preview as it is', () => {
		const jn = { ...preview, url: 'chubes4-guaic-studio.wp.build', shareUrl: undefined };
		expect( getSnapshotUrl( jn ) ).toBe( 'https://chubes4-guaic-studio.wp.build' );
	} );
} );
