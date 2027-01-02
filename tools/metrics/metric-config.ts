export interface MetricConfig {
	label: string;
	format: ( value: number ) => string;
	threshold: number;
}

const BYTES_PER_MB = 1_048_576;

const sizeFormatter = ( value: number ) => `${ ( value / BYTES_PER_MB ).toFixed( 2 ) } MB`;
const timeFormatter = ( value: number ) => `${ value } ms`;

// Switching views takes tens of milliseconds, so a small change is a real one.
const NAVIGATION_THRESHOLD_MS = 10;

// Site creation from a Blueprint downloads plugins, so its time moves with the network.
const BLUEPRINT_THRESHOLD_MS = 1000;

// An open app always does a little work. 1% of a core is 600 ms a minute.
const CPU_THRESHOLD_MS = 1200;

const METRIC_CONFIG: Record< string, MetricConfig > = {
	appSizeMac: { label: 'App Size (Mac)', format: sizeFormatter, threshold: BYTES_PER_MB },
	memoryIdle: { label: 'Memory (Idle)', format: sizeFormatter, threshold: 50 * BYTES_PER_MB },
	memoryIdleReal: {
		label: 'Real memory (Idle)',
		format: sizeFormatter,
		threshold: 30 * BYTES_PER_MB,
	},
	memoryPeak: { label: 'Memory (Peak)', format: sizeFormatter, threshold: 50 * BYTES_PER_MB },
	cpuIdle: {
		label: 'CPU per minute (Idle)',
		format: timeFormatter,
		threshold: CPU_THRESHOLD_MS,
	},
	cpuNoSites: {
		label: 'CPU per minute (Idle, no sites)',
		format: timeFormatter,
		threshold: CPU_THRESHOLD_MS,
	},
	siteNavigationFeedback: {
		label: 'Switching sites (first response)',
		format: timeFormatter,
		threshold: NAVIGATION_THRESHOLD_MS,
	},
	siteNavigation: {
		label: 'Switching sites',
		format: timeFormatter,
		threshold: NAVIGATION_THRESHOLD_MS,
	},
	settingsNavigation: {
		label: 'Switching settings sections',
		format: timeFormatter,
		threshold: NAVIGATION_THRESHOLD_MS,
	},
	chatStreaming: {
		label: 'Showing a reply as it arrives (each update)',
		format: timeFormatter,
		threshold: 5,
	},
	blueprintLightCold: {
		label: 'Blueprint, light (first time)',
		format: timeFormatter,
		threshold: BLUEPRINT_THRESHOLD_MS,
	},
	blueprintLightWarm: {
		label: 'Blueprint, light (again)',
		format: timeFormatter,
		threshold: BLUEPRINT_THRESHOLD_MS,
	},
	blueprintHeavyCold: {
		label: 'Blueprint, heavy (first time)',
		format: timeFormatter,
		threshold: BLUEPRINT_THRESHOLD_MS,
	},
	blueprintHeavyWarm: {
		label: 'Blueprint, heavy (again)',
		format: timeFormatter,
		threshold: BLUEPRINT_THRESHOLD_MS,
	},
};

const DEFAULT_METRIC_CONFIG: MetricConfig = { label: '', format: timeFormatter, threshold: 50 };

export function getMetricConfig( metric: string ): MetricConfig {
	return METRIC_CONFIG[ metric ] ?? { ...DEFAULT_METRIC_CONFIG, label: metric };
}
