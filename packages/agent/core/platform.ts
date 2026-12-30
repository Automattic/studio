import type { HostSite, StudioAgentHost } from './host';
import type { PageBrowser } from './pages';
import type { SiteAccess } from './site-access';
import type { PageJobs } from './page-jobs';
import type { UserSkill } from '@studio/common/lib/user-skills';

// The path functions the tools use: Node's own on a computer, so paths read the way it writes
// them, and POSIX ones in a browser, where every path is on a site's server.
export interface PlatformPath {
	join( ...paths: string[] ): string;
	resolve( ...paths: string[] ): string;
	relative( from: string, to: string ): string;
	dirname( path: string ): string;
	basename( path: string ): string;
	extname( path: string ): string;
	isAbsolute( path: string ): boolean;
	sep: string;
}

/**
 * What the runtime the agent runs in provides: Node on a computer, or a browser. The host is what
 * the app does for the agent; the platform is what the place it runs in can do.
 */
export interface AgentPlatform {
	path: PlatformPath;
	// Whether an address is on this machine or its network, or is this machine.
	network: {
		isLocal( address: string ): boolean;
		isLoopback( address: string ): boolean;
	};
	// The browser the page tools open pages in. Without one, `runPageJob` runs them elsewhere.
	browser?: PageBrowser;
	runPageJob?< Name extends keyof PageJobs >(
		name: Name,
		args: Parameters< PageJobs[ Name ] >
	): ReturnType< PageJobs[ Name ] >;
	// A Studio site on this computer. A browser has none: its sites are all live.
	localSite?( host: StudioAgentHost, site: HostSite ): SiteAccess;
	// A file outside the sites, such as a request body or an image another tool saved; `file:` URLs too.
	readFile( file: string ): Promise< Uint8Array >;
	// Keeps an image the agent made where the app can show it.
	saveImage(
		host: StudioAgentHost,
		name: string,
		bytes: Uint8Array
	): Promise< { path: string; fileUrl: string } >;
	readUserSkill( skill: UserSkill ): Promise< string >;
}

let current: AgentPlatform | undefined;

// Each runtime sets its platform once, as it loads.
export function setPlatform( value: AgentPlatform ): void {
	current = value;
}

export function platform(): AgentPlatform {
	if ( ! current ) {
		throw new Error(
			'The agent has no platform: import it from a runtime, such as @studio/agent/node.'
		);
	}
	return current;
}
