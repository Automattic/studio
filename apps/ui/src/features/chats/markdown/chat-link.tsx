import { useConnector } from '@/data/core';
import { useIsSiteBusy, useSites } from '@/data/queries/use-sites';
import { useSiteAddress } from '@/data/queries/use-site-file';
import { useOptionalSessionPreviewUI } from '@/data/use-session-ui';
import { useServerLink } from '@/features/chats/site-files';
import { getSiteUrl, useSiteToolActions } from '@/features/sites';
import styles from './style.module.css';
import type { SiteDetails } from '@/data/core';
import type { ComponentProps, MouseEvent, ReactNode } from 'react';

// The path and query of `href` when it points at `site`, else null.
export function sitePathForUrl( site: SiteDetails, href: string ): string | null {
	let url: URL;
	try {
		url = new URL( href );
	} catch {
		return null;
	}
	const origins = new Set( [ getSiteUrl( site ), `http://localhost:${ site.port }` ] );
	const matches = [ ...origins ].some( ( siteUrl ) => {
		try {
			return new URL( siteUrl ).origin === url.origin;
		} catch {
			return false;
		}
	} );
	return matches ? `${ url.pathname }${ url.search }${ url.hash }` : null;
}

// The name of an uploaded file, or undefined for a page.
function uploadedFilename( path: string ) {
	const name = /\/uploads\/(?:.*\/)?([^/]+\.\w+)$/.exec( path )?.[ 1 ];
	try {
		return name && decodeURIComponent( name );
	} catch {
		return name;
	}
}

function isModifiedClick( event: MouseEvent ) {
	return event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
}

function Anchor( {
	href,
	children,
	...props
}: Omit< ComponentProps< 'a' >, 'className' | 'target' | 'rel' > ) {
	return (
		<a className={ styles.a } href={ href } target="_blank" rel="noreferrer noopener" { ...props }>
			{ children }
		</a>
	);
}

function SiteLink( {
	site,
	path,
	href,
	children,
}: {
	site: SiteDetails;
	path: string;
	href: string;
	children: ReactNode;
} ) {
	const connector = useConnector();
	const preview = useOptionalSessionPreviewUI();
	const busy = useIsSiteBusy( site );
	const { openPath } = useSiteToolActions( site );
	const handleClick = ( event: MouseEvent< HTMLAnchorElement > ) => {
		event.preventDefault();
		if ( preview?.open && ! busy && ! isModifiedClick( event ) ) {
			openPath( path );
		} else {
			void connector.openExternalUrl( href );
		}
	};
	return (
		<Anchor href={ href } onClick={ handleClick }>
			{ children }
		</Anchor>
	);
}

function ServerLink( {
	site,
	href,
	children,
}: {
	site: SiteDetails;
	href: string;
	children: ReactNode;
} ) {
	const link = useServerLink( site, href, uploadedFilename( new URL( href ).pathname ) );
	return (
		<Anchor href={ href } { ...link }>
			{ children }
		</Anchor>
	);
}

// Links to the previewed site open in the preview while it is open; other
// links, other sites' included, open in the system browser, as they do from
// inside the preview.
export function ChatLink( { href, children }: { href?: string; children: ReactNode } ) {
	const connector = useConnector();
	const preview = useOptionalSessionPreviewUI();
	const { data: sites } = useSites();
	const site = sites?.find( ( site ) => site.id === preview?.siteId );
	const { serverSite } = useSiteAddress( href );
	if ( href && serverSite ) {
		return (
			<ServerLink site={ serverSite } href={ href }>
				{ children }
			</ServerLink>
		);
	}
	const path = href && site ? sitePathForUrl( site, href ) : null;
	if ( href && site && path !== null ) {
		return (
			<SiteLink site={ site } path={ path } href={ href }>
				{ children }
			</SiteLink>
		);
	}
	const handleClick = ( event: MouseEvent< HTMLAnchorElement > ) => {
		if ( ! href ) {
			return;
		}
		event.preventDefault();
		void connector.openExternalUrl( href );
	};
	return (
		<Anchor href={ href } onClick={ handleClick }>
			{ children }
		</Anchor>
	);
}
