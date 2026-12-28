import { aiSessionBelongsToSite } from '@studio/agent/protocol/sessions/owner-site';
import { TRACKS_EVENTS } from '@studio/common/lib/record-tracks-event';
import { useNavigate } from '@tanstack/react-router';
import { useCallback } from 'react';
import { useConnector } from '@/data/core';
import { resumeChat } from '@/data/last-visited';
import { useSessions } from '@/data/queries/use-sessions';
import { NARROW_WORKSPACE_QUERY } from '@/data/resizable-panels';
import { useSessionPreviewActions } from '@/data/use-session-ui';
import { useUserWorkspaceLayoutTransition } from '@/data/use-workspace-layout-tracks';
import type { SiteDetails } from '@/data/core';

export function canStartSiteChat( site: SiteDetails ) {
	return ! site.agentsOnly || !! site.agents?.length;
}

export function useOpenSite() {
	const navigate = useNavigate();
	const connector = useConnector();
	const { data: sessions } = useSessions();
	const preview = useSessionPreviewActions();

	return useCallback(
		( site: SiteDetails ) => {
			void connector.trackEvent( TRACKS_EVENTS.PANEL_OPENED, { panel: 'assistant' } );
			preview?.setSite( site.id, { running: !! site.running } );
			if ( ! canStartSiteChat( site ) ) {
				void navigate( { to: '/sites/$siteId', params: { siteId: site.id } } );
				return;
			}
			const session = resumeChat(
				site.id,
				( sessions ?? [] ).filter(
					( session ) =>
						!! session.firstPrompt && ! session.archived && aiSessionBelongsToSite( session, site )
				)
			);
			if ( site.running && session ) {
				void navigate( { to: '/sessions/$sessionId', params: { sessionId: session.id } } );
			} else {
				void navigate( { to: '/sites/$siteId/new', params: { siteId: site.id } } );
			}
		},
		[ connector, navigate, preview, sessions ]
	);
}

export function useRevealSiteChat() {
	const preview = useSessionPreviewActions();
	const setOpen = preview?.setOpen;
	const setChatHidden = preview?.setChatHidden;
	return useCallback(
		( siteId: string ) => {
			if ( window.matchMedia( NARROW_WORKSPACE_QUERY ).matches ) {
				setOpen?.( false, { siteId } );
			} else {
				setChatHidden?.( false, siteId );
			}
		},
		[ setOpen, setChatHidden ]
	);
}

export function useOpenSiteChat() {
	const navigate = useNavigate();
	const revealChat = useRevealSiteChat();
	return useCallback(
		( siteId: string, sessionId: string ) => {
			revealChat( siteId );
			return navigate( { to: '/sessions/$sessionId', params: { sessionId } } );
		},
		[ navigate, revealChat ]
	);
}

export function useOpenNewChat() {
	const navigate = useNavigate();
	const revealChat = useRevealSiteChat();
	const runLayoutTransition = useUserWorkspaceLayoutTransition();

	return ( siteId: string ) =>
		runLayoutTransition( () => {
			revealChat( siteId );
			return navigate( { to: '/sites/$siteId/new', params: { siteId } } );
		}, siteId );
}
