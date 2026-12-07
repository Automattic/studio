import { useConnector } from '@/data/core';
import { useIsSiteBusy, useSites } from '@/data/queries/use-sites';
import { useOptionalSessionPreviewUI } from '@/data/use-session-ui';
import { getSiteUrl, useSiteToolActions } from '@/features/sites';
import styles from './style.module.css';
import type { SiteDetails } from '@/data/core';
import type { MouseEvent, ReactNode } from 'react';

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

function isModifiedClick( event: MouseEvent ) {
	return event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
}

function Anchor( {
	href,
	children,
	onClick,
}: {
	href?: string;
	children: ReactNode;
	onClick: ( event: MouseEvent< HTMLAnchorElement > ) => void;
} ) {
	return (
		<a
			className={ styles.a }
			href={ href }
			onClick={ onClick }
			target="_blank"
			rel="noreferrer noopener"
		>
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

// Links to a WordPress Studio site open in the preview while it is open;
// other links open in the system browser.
export function ChatLink( { href, children }: { href?: string; children: ReactNode } ) {
	const connector = useConnector();
	const preview = useOptionalSessionPreviewUI();
	const { data: sites } = useSites();
	const match =
		href && preview
			? sites
					?.map( ( site ) => ( { site, path: sitePathForUrl( site, href ) } ) )
					.find( ( { path } ) => path !== null )
			: undefined;
	if ( href && match?.path ) {
		return (
			<SiteLink site={ match.site } path={ match.path } href={ href }>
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
