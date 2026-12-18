import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'vitest';
import { imageStats } from '../lib/images.mjs';

function site( files ) {
	const dir = mkdtempSync( path.join( os.tmpdir(), 'bench-images-' ) );
	for ( const [ name, bytes ] of Object.entries( files ) ) {
		mkdirSync( path.dirname( path.join( dir, name ) ), { recursive: true } );
		writeFileSync( path.join( dir, name ), bytes );
	}
	return dir;
}

test( 'images: the same bytes count once, WordPress copies not at all', () => {
	const dir = site( {
		'a/wp-content/themes/cafe/assets/hero.webp': 'A',
		'a/wp-content/uploads/2026/12/hero.webp': 'A',
		'a/wp-content/uploads/2026/12/hero-300x200.webp': 'a',
		'a/wp-content/uploads/2026/12/hero-scaled.webp': 'aa',
		'a/wp-content/uploads/2026/12/menu.webp': 'B',
	} );
	const stats = imageStats( dir );
	assert.equal( stats.count, 2 );
	assert.equal( stats.files, 3 );
	assert.equal( stats.source, 'other' );
} );

test( 'images: the bench image tool and Studio’s tool are an image model; curl is stock', () => {
	const dir = site( {
		'a/wp-content/themes/cafe/img/hero.webp': 'A',
		'a-src/build/shot-1.png': 'S',
		'a/wp-content/uploads/2026/12/latte-1.webp': 'B',
		'a/wp-content/uploads/2026/12/pastries.jpg': 'C',
	} );
	const events = [
		{
			toolName: 'mcp__bench_images__generate_images',
			input: { images: [ { path: '/tmp/x/a/img/hero.webp', prompt: 'p' } ] },
		},
		{
			toolName: 'generate_images',
			input: { images: [ { path: '/tmp/x/a/wp-content/uploads/latte.webp' } ] },
		},
		{
			toolName: 'shell',
			input: {
				command:
					"mkdir -p /tmp/m\ncurl -fsSL 'https://images.unsplash.com/photo-1?w=1600' -o /tmp/m/pastries.jpg",
			},
		},
		{
			toolName: 'shell',
			input: { command: "curl -fsSL 'https://fonts.googleapis.com/css2?family=DM+Sans'" },
		},
	];
	const stats = imageStats( dir, events );
	assert.deepEqual(
		{
			count: stats.count,
			ai: stats.ai,
			downloaded: stats.downloaded,
			source: stats.source,
			calls: stats.generateCalls,
		},
		{ count: 3, ai: 2, downloaded: 1, source: 'ai+stock', calls: 2 }
	);
	assert.equal( imageStats( dir, events.slice( 2 ) ).source, 'stock' );
	assert.equal(
		imageStats( dir, events.slice( 3 ) ).source,
		'other',
		'a font download is not an image'
	);
} );

test( 'images: agy’s call_mcp_tool for generate_images is the image tool', () => {
	const dir = site( { 'a/wp-content/uploads/2026/12/hero-cafe.webp': 'A' } );
	const stats = imageStats( dir, [
		{
			toolName: 'call_mcp_tool',
			input: {
				Arguments: { images: [ { path: '/root/scratch/hero-cafe.webp' } ] },
				ToolName: 'generate_images',
			},
		},
	] );
	assert.deepEqual( [ stats.ai, stats.source, stats.generateCalls ], [ 1, 'ai', 1 ] );
} );
