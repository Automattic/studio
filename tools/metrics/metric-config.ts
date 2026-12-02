export interface MetricConfig {
	label: string;
	format: ( value: number ) => string;
	threshold: number;
}

const BYTES_PER_MB = 1_048_576;

const sizeFormatter = ( value: number ) => `${ ( value / BYTES_PER_MB ).toFixed( 2 ) } MB`;
const timeFormatter = ( value: number ) => `${ value } ms`;

// Site creation from a Blueprint downloads plugins, so its time moves with the network.
const BLUEPRINT_THRESHOLD_MS = 1000;

const METRIC_CONFIG: Record< string, MetricConfig > = {
	appSizeMac: { label: 'App Size (Mac)', format: sizeFormatter, threshold: BYTES_PER_MB },
	memoryIdle: { label: 'Memory (Idle)', format: sizeFormatter, threshold: 50 * BYTES_PER_MB },
	memoryPeak: { label: 'Memory (Peak)', format: sizeFormatter, threshold: 50 * BYTES_PER_MB },
	appStartup: { label: 'App Startup', format: timeFormatter, threshold: 50 },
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
