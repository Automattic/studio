import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
	applySelection,
	hasPulledFiles,
	isFullPull,
	markFilesPulled,
	pullSelectionFromSyncOptions,
} from 'cli/lib/pull/pull-selection';
import { emptyReprintMetadata } from 'cli/lib/pull/reprint-metadata';
import {
	buildCategoryPullTree,
	fetchJetpackPullTree,
	mapCheckedNodesToSelection,
	selectPullItems,
} from 'cli/lib/pull/reprint-selector';
import { LoggerError } from 'cli/logger';
import type { SyncOption } from '@studio/common/types/sync';

vi.mock( 'cli/lib/pull/reprint-selector', async ( importOriginal ) => ( {
	...( await importOriginal< typeof import('cli/lib/pull/reprint-selector') >() ),
	fetchJetpackPullTree: vi.fn(),
	selectPullItems: vi.fn(),
} ) );

describe( 'pullSelectionFromSyncOptions', () => {
	// The app's presets and file picks, as `studio pull --options` receives them.
	it.each< [ string, SyncOption[], string[] | undefined, object ] >( [
		[ 'everything', [ 'all' ], undefined, {} ],
		[ 'the database', [ 'sqls' ], undefined, { skipFiles: true } ],
		[
			'all files',
			[ 'plugins', 'themes', 'uploads', 'contents' ],
			undefined,
			{ skipDatabase: true },
		],
		[
			'some folders',
			[ 'themes', 'sqls' ],
			undefined,
			{ only: [ 'themes' ], skipDatabase: false },
		],
		[
			'picked files',
			[ 'paths' ],
			[ 'plugins/akismet' ],
			{ only: [ 'plugins/akismet' ], skipDatabase: true },
		],
		[ 'only the database, picked', [ 'sqls' ], [], { skipFiles: true } ],
	] )( 'pulls %s', ( _, options, only, expected ) => {
		expect( pullSelectionFromSyncOptions( options, only ) ).toEqual( expected );
	} );
} );

describe( 'isFullPull', () => {
	it.each( [
		[ 'everything', {}, true ],
		[ 'without the database', { skipDatabase: true }, false ],
		[ 'only the database, after a first pull', { skipFiles: true }, false ],
		[ 'only the database, on a first pull', { databaseOnly: true }, false ],
		[ 'some paths', { fileOnlyPaths: [ ':wp-content:/plugins' ] }, false ],
	] )( 'is %s', ( _, selection, expected ) => {
		expect( isFullPull( selection ) ).toBe( expected );
	} );
} );

describe( 'applySelection with the picker', () => {
	const stdinIsTTY = process.stdin.isTTY;
	let root: string;

	beforeEach( () => {
		root = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-pull-selection-' ) );
		process.stdin.isTTY = true;
		vi.mocked( fetchJetpackPullTree ).mockResolvedValue( [
			{ name: 'Database', value: 'database' },
		] as never );
	} );

	afterEach( () => {
		process.stdin.isTTY = stdinIsTTY;
		fs.rmSync( root, { recursive: true, force: true } );
		vi.resetAllMocks();
	} );

	const pick = (
		picked: Awaited< ReturnType< typeof selectPullItems > >,
		filesUnavailable = false
	) => {
		vi.mocked( selectPullItems ).mockResolvedValue( picked );
		return applySelection( {
			session: {
				sitePath: path.join( root, 'site' ),
				stateDirectory: path.join( root, 'state' ),
				rawDirectory: path.join( root, 'raw' ),
			} as never,
			isFirstPull: true,
			reprintMetadata: {
				...emptyReprintMetadata,
				sourceSite: {
					...emptyReprintMetadata.sourceSite,
					contentDirectory: '/srv/htdocs/wp-content',
				},
			},
			cli: {},
			wpComAccessToken: 'token',
			wpComSiteId: 1,
			filesUnavailable,
		} );
	};

	it( 'offers fixed categories when the remote has no backup', async () => {
		vi.mocked( fetchJetpackPullTree ).mockRejectedValue(
			new LoggerError( 'Failed to fetch latest rewind ID', undefined, 'missing_backup' )
		);
		const tree = buildCategoryPullTree();
		const plugins = tree[ 1 ].children![ 0 ];
		const selection = await pick( mapCheckedNodesToSelection( [ tree[ 0 ], plugins ] ) );
		expect( selectPullItems ).toHaveBeenCalledWith( tree, {
			allowDatabaseOnly: true,
			token: undefined,
			remoteSiteId: undefined,
		} );
		expect( tree[ 1 ].children?.map( ( node ) => node.value ) ).toEqual( [
			'plugins',
			'themes',
			'uploads',
		] );
		expect( selection ).toEqual( {
			skipDatabase: false,
			fileOnlyPaths: [ ':wp-content:/plugins' ],
		} );
	} );

	it( 'skips the backup lookup when the remote needs an upgrade', async () => {
		await pick( { fileOnlyPaths: [], skipDatabase: false, hasAnyFile: true }, true );
		expect( fetchJetpackPullTree ).not.toHaveBeenCalled();
		expect( selectPullItems ).toHaveBeenCalledWith( buildCategoryPullTree(), {
			allowDatabaseOnly: true,
			token: undefined,
			remoteSiteId: undefined,
		} );
	} );

	it( 'surfaces other backup lookup failures', async () => {
		vi.mocked( fetchJetpackPullTree ).mockRejectedValue( new Error( 'Network failure' ) );
		await expect( pick( undefined ) ).rejects.toThrow( 'Network failure' );
		expect( selectPullItems ).not.toHaveBeenCalled();
	} );

	it( 'records a database-only first pull', async () => {
		const selection = await pick( { fileOnlyPaths: [], skipDatabase: false, hasAnyFile: false } );

		expect( selection ).toEqual( { skipDatabase: false, databaseOnly: true } );
	} );

	it( 'records the picked paths without WordPress core', async () => {
		const selection = await pick( {
			fileOnlyPaths: [ ':wp-content:/plugins' ],
			skipDatabase: false,
			hasAnyFile: true,
		} );

		expect( selection ).toEqual( {
			skipDatabase: false,
			fileOnlyPaths: [ ':wp-content:/plugins' ],
		} );
	} );
} );

describe( 'applySelection after an interrupted pull', () => {
	let root: string;

	beforeEach( () => {
		root = fs.mkdtempSync( path.join( os.tmpdir(), 'studio-pull-selection-' ) );
		fs.mkdirSync( path.join( root, 'state' ) );
		// A pull of a path the remote doesn't have, which fails on every resume.
		fs.writeFileSync(
			path.join( root, 'state', 'selection.json' ),
			JSON.stringify( { skipDatabase: false, fileOnlyPaths: [ ':wp-content:/missing' ] } )
		);
	} );

	afterEach( () => {
		fs.rmSync( root, { recursive: true, force: true } );
	} );

	it.each( [
		[ 'resumes it when no selection is given', undefined, [ ':wp-content:/missing' ], 0 ],
		[
			'resumes it when the same one is given',
			{ only: [ 'missing' ] },
			[ ':wp-content:/missing' ],
			0,
		],
		[
			'replaces it with another given selection',
			{ only: [ 'themes' ] },
			[ ':wp-content:/themes' ],
			1,
		],
	] )( '%s', async ( _, cli, fileOnlyPaths, aborts ) => {
		const abortInterruptedPull = vi.fn().mockResolvedValue( undefined );
		const selection = await applySelection( {
			session: {
				sitePath: path.join( root, 'site' ),
				stateDirectory: path.join( root, 'state' ),
				rawDirectory: path.join( root, 'raw' ),
			} as never,
			isFirstPull: true,
			reprintMetadata: {
				...emptyReprintMetadata,
				sourceSite: {
					...emptyReprintMetadata.sourceSite,
					contentDirectory: '/srv/htdocs/wp-content',
				},
			},
			cli,
			wpComAccessToken: 'token',
			wpComSiteId: 1,
			abortInterruptedPull,
		} );

		expect( selection ).toEqual( { skipDatabase: false, fileOnlyPaths } );
		expect( abortInterruptedPull ).toHaveBeenCalledTimes( aborts );
	} );

	describe( 'files an interrupted pull already fetched', () => {
		const session = () =>
			( {
				sitePath: path.join( root, 'site' ),
				stateDirectory: path.join( root, 'state' ),
				rawDirectory: path.join( root, 'raw' ),
			} ) as never;
		const apply = ( cli: { only?: string[] } | undefined, pullStage: unknown = null ) =>
			applySelection( {
				session: session(),
				isFirstPull: true,
				reprintMetadata: {
					...emptyReprintMetadata,
					pullStage,
					sourceSite: {
						...emptyReprintMetadata.sourceSite,
						contentDirectory: '/srv/htdocs/wp-content',
					},
				},
				cli,
				wpComAccessToken: 'token',
				wpComSiteId: 1,
				abortInterruptedPull: vi.fn().mockResolvedValue( undefined ),
			} );

		it( 'keeps them when the pull resumes', async () => {
			markFilesPulled( session() );
			await apply( undefined );
			expect( hasPulledFiles( session() ) ).toBe( true );
		} );

		it( 'forgets them when another selection replaces the pull', async () => {
			markFilesPulled( session() );
			await apply( { only: [ 'themes' ] } );
			expect( hasPulledFiles( session() ) ).toBe( false );
		} );

		it( 'counts them done when Reprint stopped the pull in its database import', async () => {
			await apply( undefined, 'db-pull' );
			expect( hasPulledFiles( session() ) ).toBe( true );
		} );

		it( 'ignores where Reprint stopped once the pull it stopped is aborted', async () => {
			await apply( { only: [ 'themes' ] }, 'db-pull' );
			expect( hasPulledFiles( session() ) ).toBe( false );
		} );

		it( 'forgets them on a new pull', async () => {
			fs.rmSync( path.join( root, 'state', 'selection.json' ) );
			markFilesPulled( session() );
			await apply( { only: [ 'themes' ] } );
			expect( hasPulledFiles( session() ) ).toBe( false );
		} );
	} );
} );
