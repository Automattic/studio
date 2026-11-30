import { isRTL } from '@wordpress/i18n';
import { useConnector } from '@/data/core';
import { useSidebarCollapsed, useSidebarOpen, useSidebarHover } from '@/data/use-sidebar-collapsed';
import { useFullscreen } from '@/data/host/use-fullscreen';

/**
 * Which inline edge should leave a gap for the macOS window controls
 * ("traffic lights").
 *
 * The native buttons are laid out from the physical left. In LTR the flyout carries
 * the controls over the workspace. In RTL they stay on the opposite edge.
 */
export function useTrafficLightSpace(): { start: boolean; end: boolean } {
	const connector = useConnector();
	const isFullscreen = useFullscreen();
	const collapsed = useSidebarCollapsed();
	const open = useSidebarOpen();
	const { peek } = useSidebarHover();
	const visible =
		connector.reservesTrafficLightSpace &&
		! isFullscreen &&
		( ! connector.setTrafficLightState || open || peek );
	return {
		start: visible && ! isRTL() && ( ! connector.setTrafficLightState || ! collapsed ),
		end: visible && isRTL(),
	};
}
