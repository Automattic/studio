import { DirectionProvider, TooltipProvider } from '@studio/ds';
import { ICON_SIZE } from '@studio/ds/icons';
import { applyTheme } from '@studio/ds/theme';
import { QueryClientProvider } from '@tanstack/react-query';
import { defaultI18n, isRTL } from '@wordpress/i18n';
import { I18nProvider } from '@wordpress/react-i18n';
import { LucideProvider } from 'lucide-react';
import { useLayoutEffect } from 'react';
import { AgentRunProvider } from '@/data/agent-runs/provider';
import { ConnectorProvider, queryClient as defaultQueryClient } from '@/data/core';
import { useColorScheme } from '@/data/host/use-color-scheme';
import { PreviewTabsProvider } from '@/data/preview-tabs';
import { useSyncAppUpdateStatus } from '@/data/queries/use-app-update';
import { useAuthChangeToasts, useSyncAuthUserWithEvents } from '@/data/queries/use-auth-user';
import { useUntrustedCertificateWarning } from '@/data/queries/use-certificate-trust';
import { useAutoStartSites, useSyncSitesWithEvents } from '@/data/queries/use-sites';
import { useSyncSnapshotsWithEvents } from '@/data/queries/use-snapshots';
import { useSyncActivityEvents } from '@/data/queries/use-sync-site';
import { useUserPreferences } from '@/data/queries/use-user-preferences';
import { SidebarViewProvider } from '@/data/use-sidebar-view';
import { useSyncConnectSiteListener } from '@/features/sync';
import type { Connector } from '@/data/core';
import type { QueryClient } from '@tanstack/react-query';
import type { PropsWithChildren } from 'react';

interface AppProvidersProps extends PropsWithChildren {
	connector: Connector;
	queryClient?: QueryClient;
}

function SiteEventsBridge() {
	useSyncSitesWithEvents();
	useSyncSnapshotsWithEvents();
	useSyncActivityEvents();
	useSyncAuthUserWithEvents();
	useSyncConnectSiteListener();
	useAutoStartSites();
	useSyncAppUpdateStatus();
	useAuthChangeToasts();
	useUntrustedCertificateWarning();
	return null;
}

// Themes the app from the resolved color scheme and the appearance tint. Lives
// inside the connector + query providers so it can read the saved color-scheme
// preference (not just the OS setting), which is what makes the in-app
// dark/light toggle work in the browser, where there's no Electron
// `nativeTheme` to mirror it.
function ThemedApp( { children }: PropsWithChildren ) {
	const colorScheme = useColorScheme();
	const { accentColor, tintIntensity, contrast } = useUserPreferences().data ?? {};
	useLayoutEffect(
		() => applyTheme( colorScheme, { accentColor, tintIntensity, contrast } ),
		[ colorScheme, accentColor, tintIntensity, contrast ]
	);
	return (
		<DirectionProvider direction={ isRTL() ? 'rtl' : 'ltr' }>
			<LucideProvider size={ ICON_SIZE }>
				<TooltipProvider>{ children }</TooltipProvider>
			</LucideProvider>
		</DirectionProvider>
	);
}

export function AppProviders( {
	children,
	connector,
	queryClient = defaultQueryClient,
}: AppProvidersProps ) {
	return (
		<ConnectorProvider connector={ connector }>
			<QueryClientProvider client={ queryClient }>
				<AgentRunProvider>
					<SiteEventsBridge />
					<I18nProvider i18n={ defaultI18n }>
						<PreviewTabsProvider>
							<ThemedApp>
								<SidebarViewProvider>{ children }</SidebarViewProvider>
							</ThemedApp>
						</PreviewTabsProvider>
					</I18nProvider>
				</AgentRunProvider>
			</QueryClientProvider>
		</ConnectorProvider>
	);
}
