import { describe, expect, it } from 'vitest';
import { presetOptions } from './options';
import {
	checkNodes,
	localNodes,
	remoteNodes,
	restoreSelection,
	syncOptions,
	updateNodes,
} from './selection';

describe( 'sync selections', () => {
	it( 'keeps plugin directories as directories while limiting expansion', () => {
		const [ plugin ] = localNodes( [
			{ name: 'hello', path: 'wp-content/plugins/hello', isDirectory: true },
		] );
		expect( plugin.folder ).toBe( true );
		expect( plugin.expandable ).toBe( false );
	} );
	it( 'sends remote backup IDs and their paths for selective pull, and paths for push', () => {
		const nodes = checkNodes(
			remoteNodes( { theme: { id: 'backup-theme-42', type: 'dir' } }, '/wp-content/themes/' ),
			true
		);
		expect( syncOptions( nodes, false ) ).toEqual( {
			push: { optionsToSync: [ 'themes' ], specificSelectionPaths: [ 'themes/theme' ] },
			pull: {
				optionsToSync: [ 'paths' ],
				includePathList: [ 'backup-theme-42' ],
				onlyPaths: [ 'themes/theme' ],
			},
		} );
	} );
	it( 'marks a parent partially selected without including unselected children', () => {
		const nodes = localNodes( [
			{
				name: 'themes',
				path: 'wp-content/themes',
				isDirectory: true,
				children: [
					{ name: 'one', path: 'wp-content/themes/one', isDirectory: true },
					{ name: 'two', path: 'wp-content/themes/two', isDirectory: true },
				],
			},
		] );
		const updated = updateNodes( nodes, 'wp-content/themes/one', ( node ) => ( {
			...node,
			checked: true,
		} ) );
		expect( updated[ 0 ].indeterminate ).toBe( true );
		expect( syncOptions( updated, true ).push ).toEqual( {
			optionsToSync: [ 'sqls', 'themes' ],
			specificSelectionPaths: [ 'themes/one' ],
		} );
	} );
	it( 'keeps a partial upload selection in the refreshed file order', () => {
		const uploads = ( files: string[] ) =>
			localNodes( [
				{
					name: 'uploads',
					path: 'wp-content/uploads',
					isDirectory: true,
					children: files.map( ( name ) => ( {
						name,
						path: `wp-content/uploads/${ name }`,
						isDirectory: false,
					} ) ),
				},
			] );
		const saved = updateNodes(
			uploads( [ 'b.png', 'old.png' ] ),
			'wp-content/uploads/b.png',
			( node ) => ( { ...node, checked: true } )
		);
		const restored = restoreSelection( uploads( [ 'a.png', 'b.png' ] ), saved );
		expect( restored[ 0 ].indeterminate ).toBe( true );
		expect( restored[ 0 ].children ).toMatchObject( [
			{ name: 'a.png', checked: false },
			{ name: 'b.png', checked: true },
		] );
		expect( syncOptions( restored, false ).push.specificSelectionPaths ).toEqual( [
			'uploads/b.png',
		] );
	} );
	it( 'keeps lazy backup children from the first matching entry when pulling', () => {
		const [ folder ] = remoteNodes( { uploads: { id: 'dir', type: 'dir' } }, '/wp-content/' );
		const children = checkNodes(
			remoteNodes( { photo: { id: 'file', type: 'file' } }, folder.path ),
			true
		);
		const restored = restoreSelection(
			[ folder ],
			[
				{ ...folder, children, indeterminate: true },
				{ ...folder, checked: true },
			]
		);
		expect( syncOptions( restored, false ).pull.includePathList ).toEqual( [ 'file' ] );
	} );
	it( 'uses full-site transfer only when both categories are selected', () => {
		expect( presetOptions( 'all' ).push ).toEqual( { optionsToSync: [ 'all' ] } );
		expect( presetOptions( 'content' ).push.optionsToSync ).toEqual( [ 'sqls' ] );
	} );
} );
