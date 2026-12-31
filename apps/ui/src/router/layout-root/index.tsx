import { aiSessionBelongsToSite } from '@studio/agent/protocol/sessions/owner-site';
import { SITE_EVENTS } from '@studio/common/lib/cli-events';
import { getSitePortValidationError } from '@studio/common/lib/site-port';
import { useQueryClient } from '@tanstack/react-query';
import { createRootRouteWithContext, Outlet, useNavigate, useParams } from '@tanstack/react-router';
import { useEffect, useRef } from 'react';
import { useConnector } from '@/data/core';
import { SESSIONS_QUERY_KEY } from '@/data/queries/use-sessions';
import { SITES_QUERY_KEY } from '@/data/queries/use-sites';
import { isSettingsSection } from '@/data/settings-sections';
import { OpenSettingsContext, useOpenSettings } from '@/data/use-open-settings';
import { SessionUIProvider } from '@/data/use-session-ui';
import { AgentUiControl } from '@/features/agent-control';
import { ArchiveConfirmationProvider, ChatPreview } from '@/features/chats';
import { useAppMenuNavigation } from '@/features/commands';
import { useAiCreditsPurchaseResult } from '@/features/credits';
import { FeedbackDialog } from '@/features/feedback';
import { UsageNotice, WelcomeDialog } from '@/features/onboarding';
import { Tour, WhatsNew } from '@/features/tour';
import { WapuuWorldMount, SettingsDialog, StandaloneProviderConnection } from '@/features/settings';
import { AddSiteDialog, isAddSiteSection, PreviewParticles } from '@/features/sites';
import type { AiSessionSummary, Connector, SiteDetails } from '@/data/core';
import type { SettingsSectionId } from '@/data/settings-sections';
import type { AddSiteSection } from '@/features/sites';
import type { QueryClient } from '@tanstack/react-query';

export interface RouterContext {
	startupLists?: { sites: Promise< SiteDetails[] >; sessions: Promise< AiSessionSummary[] > };
	queryClient: QueryClient;
	connector: Connector;
}

function AppMenuNavigation() {
	useAppMenuNavigation();
	return null;
}

function AiCreditsPurchaseResult() {
	useAiCreditsPurchaseResult();
	return null;
}

// After the link listeners above. The host's reply crosses IPC, so listeners
// mounted higher up in the same commit are subscribed by then too.
function DeeplinkListenersReady() {
	const connector = useConnector();
	useEffect( () => connector.readyForDeeplinks?.(), [ connector ] );
	return null;
}

/**
 * Sends the user to the root — which lands on the next available site — when
 * the site they're looking at is deleted from outside the app (`studio site
 * delete` in a terminal). Deleting a site takes its chats with it, so the open
 * route would otherwise be left pointing at a session that no longer exists.
 * The in-app delete flow redirects itself, from the confirmation dialog.
 */
function DeletedSiteRedirect() {
	const connector = useConnector();
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const params = useParams( { strict: false } ) as { sessionId?: string; siteId?: string };
	// Read through a ref: the subscription outlives any single route, and
	// resubscribing on every navigation would drop in-flight events.
	const paramsRef = useRef( params );
	useEffect( () => {
		paramsRef.current = params;
	}, [ params ] );

	useEffect(
		() =>
			connector.onSiteEvent( ( event ) => {
				if ( event.event !== SITE_EVENTS.DELETED ) {
					return;
				}

				const { sessionId, siteId } = paramsRef.current;
				if ( siteId && siteId === event.siteId ) {
					void navigate( { to: '/leave', search: true } );
					return;
				}
				if ( ! sessionId ) {
					return;
				}

				// Both caches still hold pre-delete data at this point: the
				// refetches this same event triggers elsewhere haven't landed yet,
				// so the deleted site and its chats are still resolvable.
				const sites = queryClient.getQueryData< SiteDetails[] >( SITES_QUERY_KEY );
				const sessions = queryClient.getQueryData< AiSessionSummary[] >( SESSIONS_QUERY_KEY );
				const deletedSite = sites?.find( ( site ) => site.id === event.siteId );
				const openSession = sessions?.find( ( session ) => session.id === sessionId );

				const belongsToDeletedSite =
					openSession &&
					( deletedSite
						? aiSessionBelongsToSite( openSession, deletedSite )
						: openSession.ownerSiteId === event.siteId );
				if ( belongsToDeletedSite ) {
					void navigate( { to: '/leave', search: true } );
				}
			} ),
		[ connector, navigate, queryClient ]
	);

	return null;
}

export interface RootSearch {
	settings?: SettingsSectionId;
	settingsSite?: string;
	settingsFocus?: string;
	settingsPortRecovery?: number | true;
	addSite?: AddSiteSection;
	pin?: true;
	sidebarSection?: string;
	feedback?: true;
}

export const rootRoute = createRootRouteWithContext< RouterContext >()( {
	validateSearch: ( search: Record< string, unknown > ): RootSearch => ( {
		...( search.settings === 'php' || search.settings === 'debugging'
			? { settings: 'development' as const }
			: isSettingsSection( search.settings )
			? { settings: search.settings }
			: {} ),
		...( typeof search.settingsSite === 'string' ? { settingsSite: search.settingsSite } : {} ),
		...( typeof search.settingsFocus === 'string' ? { settingsFocus: search.settingsFocus } : {} ),
		...( search.settingsPortRecovery === true ||
		( typeof search.settingsPortRecovery === 'number' &&
			! getSitePortValidationError( search.settingsPortRecovery ) )
			? { settingsPortRecovery: search.settingsPortRecovery }
			: {} ),
		...( isAddSiteSection( search.addSite ) ? { addSite: search.addSite } : {} ),
		...( typeof search.sidebarSection === 'string' && isAddSiteSection( search.addSite )
			? { sidebarSection: search.sidebarSection }
			: {} ),
		...( search.pin === true || search.pin === 'true' ? { pin: true } : {} ),
		...( search.feedback === true || search.feedback === 'true' ? { feedback: true } : {} ),
	} ),
	component: RootLayout,
} );

function RootLayout() {
	const openSettings = useOpenSettings();
	return (
		<OpenSettingsContext.Provider value={ openSettings }>
			<SessionUIProvider>
				<AppMenuNavigation />
				<AgentUiControl />
				<AiCreditsPurchaseResult />
				<DeeplinkListenersReady />
				<DeletedSiteRedirect />
				<WapuuWorldMount />
				<ArchiveConfirmationProvider>
					<Outlet />
				</ArchiveConfirmationProvider>
				<SettingsDialog />
				<StandaloneProviderConnection />
				<AddSiteDialog />
				<WelcomeDialog />
				<UsageNotice />
				<FeedbackDialog />
				<Tour />
				<WhatsNew
					Chat={ ChatPreview }
					illustration={ <PreviewParticles active speed={ 0.75 } /> }
				/>
			</SessionUIProvider>
		</OpenSettingsContext.Provider>
	);
}
