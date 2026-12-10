export interface SiteSettingChanges {
	portChanged?: boolean;
	domainChanged?: boolean;
	httpsChanged?: boolean;
	phpChanged?: boolean;
	wpChanged?: boolean;
	fileAccessChanged?: boolean;
	xdebugChanged?: boolean;
	phpWorkersChanged?: boolean;
	credentialsChanged?: boolean;
	debugLogChanged?: boolean;
	debugDisplayChanged?: boolean;
	scriptDebugChanged?: boolean;
	environmentTypeChanged?: boolean;
}

export function siteNeedsRestart( changes: SiteSettingChanges ): boolean {
	const {
		portChanged,
		domainChanged,
		httpsChanged,
		phpChanged,
		wpChanged,
		fileAccessChanged,
		xdebugChanged,
		phpWorkersChanged,
		credentialsChanged,
		debugLogChanged,
		debugDisplayChanged,
		scriptDebugChanged,
		environmentTypeChanged,
	} = changes;

	return !! (
		portChanged ||
		domainChanged ||
		httpsChanged ||
		phpChanged ||
		wpChanged ||
		fileAccessChanged ||
		xdebugChanged ||
		phpWorkersChanged ||
		credentialsChanged ||
		debugLogChanged ||
		debugDisplayChanged ||
		scriptDebugChanged ||
		environmentTypeChanged
	);
}
