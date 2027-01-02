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
	connector.siteFileUrl.mockImplementation(
		( provider, site, url ) => `app-file:${ provider }/${ site }?${ url }`
	);
	connector.runSitesAction.mockImplementation( async ( _provider, action ) => {
		if ( action === 'listChannels' ) return null;
		if ( action === 'approvals' ) return [];
		return { members: [], canUpdate: false };
	} );
	const path = `/sites/ssh:${ encodeURIComponent( server.id ) }/conversations/c1`;
	return renderApp( { connector, path } );
}

const image = ( origin: string ) => ( {
	url: `${ origin }/wp-content/uploads/menu.png`,
	filename: 'menu.png',
	mediaType: 'image/png',
} );

const fromApp = ( url: string ) => `app-file:ssh/deploy@acme.test:/srv/www?${ url }`;

function watchDownloads( response: () => Response ) {
	const read = vi.spyOn( globalThis, 'fetch' ).mockImplementation( async () => response() );
	URL.createObjectURL = vi.fn( () => 'blob:file' );
	URL.revokeObjectURL = vi.fn();
	const saved: string[] = [];
	vi.spyOn( HTMLAnchorElement.prototype, 'click' ).mockImplementation( function (
		this: HTMLAnchorElement
	) {
		saved.push( this.download );
	} );
	return { read, saved };
}

const panelTabs = async () => ( await screen.findAllByRole( 'tab' ) ).length;

it( 'shows images from a site only its server can open, attached or in the text', async () => {
	const file = image( LOCAL );
	open( { text: `![Soup](${ LOCAL }/soup.png)`, files: [ file ] } );
	expect( await screen.findByRole( 'img', { name: 'menu.png' } ) ).toHaveAttribute(
		'src',
		fromApp( file.url )
	);
	expect( screen.getByRole( 'img', { name: 'Soup' } ) ).toHaveAttribute(
		'src',
		fromApp( `${ LOCAL }/soup.png` )
	);
} );

it( 'keeps an image loaded through the app when the direct load reports a late error', async () => {
	const file = image( PUBLIC );
	open( { home: PUBLIC, files: [ file ] } );
	const direct = await screen.findByRole( 'img', { name: 'menu.png' } );
	fireEvent.error( direct );
	fireEvent.error( direct );
	expect( screen.getByRole( 'img', { name: 'menu.png' } ) ).toHaveAttribute(
		'src',
		fromApp( file.url )
	);
} );

it.each( [
	[ 'a page', '/about/' ],
	[ 'an uploaded PDF', '/wp-content/uploads/menu.pdf' ],
] )( 'opens %s of such a site in the browser panel', async ( _name, path ) => {
	const { connector } = open( { text: `[Look](${ LOCAL }${ path })` } );
	const link = await screen.findByRole( 'link', { name: 'Look' } );
	const tabs = await panelTabs();
	fireEvent.click( link );
	await waitFor( () => expect( screen.getAllByRole( 'tab' ) ).toHaveLength( tabs + 1 ) );
	expect( connector.openExternalUrl ).not.toHaveBeenCalled();
} );

it( 'opens an attached image of such a site in the browser panel', async () => {
	open( { files: [ image( LOCAL ) ] } );
	const link = await screen.findByRole( 'link', { name: 'menu.png' } );
	const tabs = await panelTabs();
	fireEvent.click( link );
	await waitFor( () => expect( screen.getAllByRole( 'tab' ) ).toHaveLength( tabs + 1 ) );
} );

it( 'opens a page and an attached PDF of such a site in the browser when asked to', async () => {
	const page = `${ LOCAL }/about/`;
	const pdf = `${ LOCAL }/wp-content/uploads/menu.pdf`;
	const { connector } = open( {
		text: `[Look](${ page })`,
		files: [ { url: pdf, filename: 'menu.pdf', mediaType: 'application/pdf' } ],
	} );
	fireEvent.click( await screen.findByRole( 'link', { name: 'Look' } ), { metaKey: true } );
	fireEvent.click( screen.getByRole( 'link', { name: 'menu.pdf' } ), { metaKey: true } );
	// With the site, whose connection makes its address answer on this computer.
	const site = 'ssh:deploy@acme.test:/srv/www';
	expect( connector.openExternalUrl.mock.calls ).toEqual( [
		[ page, site ],
		[ pdf, site ],
	] );
} );

it( 'saves a file the panel can’t show, without a tab', async () => {
	const { read, saved } = watchDownloads( () => new Response( 'soup' ) );
	const list = `${ LOCAL }/wp-content/uploads/2026/list.csv`;
	const menu = `${ LOCAL }/wp-content/uploads/menu.zip`;
	const { connector } = open( {
		text: `[The list](${ list })`,
		files: [ { url: menu, filename: 'Menu.zip', mediaType: 'application/zip' } ],
	} );
	const chip = await screen.findByRole( 'link', { name: 'Menu.zip' } );
	const tabs = await panelTabs();
	fireEvent.click( chip );
	await waitFor( () => expect( saved ).toEqual( [ 'Menu.zip' ] ) );
	fireEvent.click( screen.getByRole( 'link', { name: 'The list' } ) );
	await waitFor( () => expect( saved ).toEqual( [ 'Menu.zip', 'list.csv' ] ) );
	expect( read.mock.calls.map( ( [ url ] ) => url ) ).toEqual( [
		fromApp( menu ),
		fromApp( list ),
	] );
	expect( screen.getAllByRole( 'tab' ) ).toHaveLength( tabs );
	expect( connector.openExternalUrl ).not.toHaveBeenCalled();
} );

it( 'saves every file where no panel can show the site', async () => {
	const { saved } = watchDownloads( () => new Response( 'png' ) );
	const { connector } = open( { files: [ image( LOCAL ) ] } );
	Object.assign( connector, { openLivePreview: undefined } );
	fireEvent.click( await screen.findByRole( 'link', { name: 'menu.png' } ) );
	await waitFor( () => expect( saved ).toEqual( [ 'menu.png' ] ) );
} );

it( 'says why a file can’t be saved', async () => {
	const { saved } = watchDownloads( () =>
		Response.json( { error: 'Could not reach the site.' }, { status: 502 } )
	);
	open( {
		files: [ { url: `${ LOCAL }/list.csv`, filename: 'list.csv', mediaType: 'text/csv' } ],
	} );
	fireEvent.click( await screen.findByRole( 'link', { name: 'list.csv' } ) );
	expect( await screen.findByText( 'Couldn’t open the file' ) ).toBeVisible();
	expect( screen.getByText( 'Could not reach the site.' ) ).toBeVisible();
	expect( saved ).toEqual( [] );
} );

it( 'loads a public site’s image directly, and through the app when that fails', async () => {
	const file = image( PUBLIC );
	const { connector } = open( { home: PUBLIC, files: [ file ] } );
	const shown = await screen.findByRole( 'img', { name: 'menu.png' } );
	expect( shown ).toHaveAttribute( 'src', file.url );
	fireEvent.error( shown );
	expect( screen.getByRole( 'img', { name: 'menu.png' } ) ).toHaveAttribute(
		'src',
		fromApp( file.url )
	);
	fireEvent.click( screen.getByRole( 'link', { name: 'menu.png' } ) );
	expect( connector.openExternalUrl ).toHaveBeenCalledWith( file.url );
	fireEvent.error( screen.getByRole( 'img', { name: 'menu.png' } ) );
	expect( screen.queryByRole( 'img', { name: 'menu.png' } ) ).not.toBeInTheDocument();
} );

it( 'never asks the site for another address', async () => {
	open( { files: [ image( 'http://localhost:9999' ) ] } );
	const shown = await screen.findByRole( 'img', { name: 'menu.png' } );
	expect( shown ).toHaveAttribute( 'src', 'http://localhost:9999/wp-content/uploads/menu.png' );
	fireEvent.error( shown );
	expect( screen.queryByRole( 'img', { name: 'menu.png' } ) ).not.toBeInTheDocument();
} );
