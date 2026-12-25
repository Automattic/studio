import { isRTL } from '@wordpress/i18n';
import { useConnector } from '@/data/core';
import { useSidebarCollapsed } from '@/data/use-sidebar-collapsed';
import { useFullscreen } from '@/data/host/use-fullscreen';

/**
 * Which inline edge should leave a gap for the macOS window controls
 * ("traffic lights").
 *
 * The buttons stay on the physical left. The fixed sidebar toggle already
 * reserves their space in the collapsed LTR header.
 */
export function useTrafficLightSpace(): { start: boolean; end: boolean } {
	const connector = useConnector();
	const isFullscreen = useFullscreen();
	const collapsed = useSidebarCollapsed();
	const visible = connector.reservesTrafficLightSpace && ! isFullscreen;
	return {
		start: visible && ! isRTL() && ( ! connector.setTrafficLightState || ! collapsed ),
		end: visible && isRTL(),
	};
}
