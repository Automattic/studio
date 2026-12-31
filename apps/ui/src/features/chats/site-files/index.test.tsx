import { fireEvent, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createFakeConnector } from '@/test/fake-connector';
import { renderApp } from '@/test/render';
import type { SiteConversation } from '@/data/core';

const LOCAL = 'http://localhost:8881';
const PUBLIC = 'https://acme.test';

afterEach( () => vi.restoreAllMocks() );

function open( {
	home = LOCAL,
	text = '',
	files,
}: { home?: string } & Partial< Pick< SiteConversation[ 'messages' ][ 0 ], 'text' | 'files' > > ) {
	const server = {
		id: 'deploy@acme.test:/srv/www',
		name: 'Acme',
		url: home,
		contentDir: '/srv/www/wp-content',
		agents: [ { id: 'helper', name: 'Helper' } ],
	};
	const conversation: SiteConversation = {
		id: 'c1',
		messages: [ { id: 'm1', role: 'assistant', agent: 'helper', text, files } ],
	};
	const connector = createFakeConnector(
		{ preferences: { multiplayer: true } },
		{
			listAccountSites: async ( provider ) => ( provider === 'ssh' ? [ server ] : [] ) as never,
			listSiteConversations: async () => [ { id: 'c1', title: 'Menu' } ] as never,
			getSiteConversation: async () => structuredClone( conversation ),
		}
	);
	const read = vi.fn( async ( _url: string ) => ( { data: 'cG5n', mediaType: 'image/png' } ) );
	connector.runSitesAction.mockImplementation( async ( _provider, action, input ) => {
		if ( action === 'listChannels' ) return null;
		if ( action === 'approvals' ) return [];
		if ( action === 'readConversationFile' ) {
			expect( input!.site ).toBe( server.id );
			return read( input!.url );
		}
		return { members: [], canUpdate: false };
	} );
	const path = `/sites/ssh:${ encodeURIComponent( server.id ) }/conversations/c1`;
	return { ...renderApp( { connector, path } ), read };
}

const image = ( origin: string ) => ( {
	url: `${ origin }/wp-content/uploads/menu.png`,
	filename: 'menu.png',
	mediaType: 'image/png',
} );

function watchDownloads() {
	URL.createObjectURL = vi.fn( () => 'blob:file' );
	URL.revokeObjectURL = vi.fn();
	const saved: string[] = [];
	vi.spyOn( HTMLAnchorElement.prototype, 'click' ).mockImplementation( function (
		this: HTMLAnchorElement
	) {
		saved.push( this.download );
	} );
	return saved;
}

it( 'shows images from a site only its server can open, attached or in the text', async () => {
	const file = image( LOCAL );
	const { read } = open( { text: `![Soup](${ LOCAL }/soup.png)`, files: [ file ] } );
	for ( const name of [ 'menu.png', 'Soup' ] ) {
		expect( await screen.findByRole( 'img', { name } ) ).toHaveAttribute(
			'src',
			'data:image/png;base64,cG5n'
		);
	}
	expect( read.mock.calls.flat().sort() ).toEqual( [ `${ LOCAL }/soup.png`, file.url ] );
} );

it( 'saves a file from such a site instead of opening its address here', async () => {
	const saved = watchDownloads();
	const { connector, read } = open( {
		text: `[The list](${ LOCAL }/wp-content/uploads/2026/list.csv)`,
		files: [ { ...image( LOCAL ), filename: 'menu.csv', mediaType: 'text/csv' } ],
	} );
	expect( fireEvent.click( await screen.findByRole( 'link', { name: 'menu.csv' } ) ) ).toBe(
		false
	);
	await waitFor( () => expect( saved ).toEqual( [ 'menu.csv' ] ) );
	fireEvent.click( screen.getByRole( 'link', { name: 'The list' } ) );
	await waitFor( () => expect( saved ).toEqual( [ 'menu.csv', 'list.csv' ] ) );
	expect( read ).toHaveBeenCalledTimes( 2 );
	expect( connector.openExternalUrl ).not.toHaveBeenCalled();
} );

it( 'opens a public site’s file in the system browser', async () => {
	const file = image( PUBLIC );
	const { connector, read } = open( { home: PUBLIC, files: [ file ] } );
	fireEvent.click( await screen.findByRole( 'link', { name: 'menu.png' } ) );
	expect( connector.openExternalUrl ).toHaveBeenCalledWith( file.url );
	expect( read ).not.toHaveBeenCalled();
} );

it( 'opens a page of such a site in the browser panel', async () => {
	const { connector } = open( { text: `[About](${ LOCAL }/about/)` } );
	const link = await screen.findByRole( 'link', { name: 'About' } );
	const tabs = ( await screen.findAllByRole( 'tab' ) ).length;
	fireEvent.click( link );
	await waitFor( () => expect( screen.getAllByRole( 'tab' ) ).toHaveLength( tabs + 1 ) );
	expect( connector.openExternalUrl ).not.toHaveBeenCalled();
} );

it( 'says why a file can’t be opened', async () => {
	const saved = watchDownloads();
	const { read } = open( { files: [ { ...image( LOCAL ), mediaType: 'text/csv' } ] } );
	read.mockRejectedValue( new Error( 'Could not reach the site.' ) );
	fireEvent.click( await screen.findByRole( 'link', { name: 'menu.png' } ) );
	expect( await screen.findByText( 'Couldn’t open the file' ) ).toBeVisible();
	expect( screen.getByText( 'Could not reach the site.' ) ).toBeVisible();
	expect( saved ).toEqual( [] );
} );

it( 'loads a public site’s image directly, and reads it when the app can’t', async () => {
	const file = image( PUBLIC );
	const { read } = open( { home: PUBLIC, files: [ file ] } );
	const shown = await screen.findByRole( 'img', { name: 'menu.png' } );
	expect( shown ).toHaveAttribute( 'src', file.url );
	expect( read ).not.toHaveBeenCalled();
	fireEvent.error( shown );
	await waitFor( () =>
		expect( screen.getByRole( 'img', { name: 'menu.png' } ) ).toHaveAttribute(
			'src',
			'data:image/png;base64,cG5n'
		)
	);
	expect( screen.getByRole( 'link', { name: 'menu.png' } ) ).toHaveAttribute( 'href', file.url );
} );

it( 'never asks the site for another address', async () => {
	const { read } = open( { files: [ image( 'http://localhost:9999' ) ] } );
	fireEvent.error( await screen.findByRole( 'img', { name: 'menu.png' } ) );
	await waitFor( () =>
		expect( screen.queryByRole( 'img', { name: 'menu.png' } ) ).not.toBeInTheDocument()
	);
	expect( read ).not.toHaveBeenCalled();
} );
