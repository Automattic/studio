import { stat } from 'node:fs/promises';
import { getConfigPath, readConfig, updateConfig } from './config/store';
import { isErrnoException } from './is-errno-exception';
import { TRACKS_EVENTS, type TracksEventName, type TracksProps } from './record-tracks-event';

/**
 * Local first-launch time, shared by the Desktop app and the CLI through `config.json`.
 * The timestamp itself is never sent. Activation events carry only a coarse bucket of how
 * long ago that launch was, so a signed-in event still cannot be joined to the install's
 * anonymous events. See `docs/design-docs/analytics-tracks.md`.
 */

const MS_PER_DAY = 86_400_000;

type DaysSinceFirstLaunchBucket = '0' | '1-7' | '8-28' | '28+';

// Forever MC Stats groups: their `lastBump` value is the first CLI launch, not a later week.
const CLI_FIRST_LAUNCH_STAT_GROUPS = [
	'studio-cli-lch-1st-npm',
	'studio-cli-lch-1st-app',
	'studio-cli-lch-1st-std',
];

const ACTIVATION_EVENTS = new Set< TracksEventName >( [
	TRACKS_EVENTS.PREVIEW_SITE_CREATE,
	TRACKS_EVENTS.SYNC_PUSH,
	TRACKS_EVENTS.SITE_EXPORT,
] );

export function daysSinceFirstLaunchBucket(
	firstLaunchAt: number,
	now = Date.now()
): DaysSinceFirstLaunchBucket {
	const days = Math.max( 0, Math.floor( ( now - firstLaunchAt ) / MS_PER_DAY ) );
	if ( days === 0 ) {
		return '0';
	}
	if ( days <= 7 ) {
		return '1-7';
	}
	if ( days <= 28 ) {
		return '8-28';
	}
	return '28+';
}

function timestampsIn(
	lastBump: Record< string, Record< string, number > >,
	groups?: string[]
): number[] {
	const entries = groups
		? groups.flatMap( ( group ) => Object.values( lastBump[ group ] ?? {} ) )
		: Object.values( lastBump ).flatMap( ( stats ) => Object.values( stats ) );
	return entries.filter( ( value ) => Number.isFinite( value ) && value > 0 );
}

async function configBirthtimeMs(): Promise< number | undefined > {
	try {
		const { birthtimeMs, ctimeMs } = await stat( getConfigPath() );
		const value = birthtimeMs > 0 ? birthtimeMs : ctimeMs;
		return value > 0 ? value : undefined;
	} catch ( error ) {
		if ( isErrnoException( error ) && error.code === 'ENOENT' ) {
			return undefined;
		}
		throw error;
	}
}

function installLooksUsed( config: Awaited< ReturnType< typeof readConfig > > ): boolean {
	return (
		Object.keys( config.stats.lastBump ).length > 0 ||
		Boolean( config.install.analyticsId ) ||
		Boolean( config.install.sentryUserId ) ||
		config.sites.length > 0 ||
		config.preferences.onboardingCompleted === true
	);
}

async function recoverFirstLaunchAt(
	config: Awaited< ReturnType< typeof readConfig > >
): Promise< number | undefined > {
	const cliFirstLaunch = timestampsIn( config.stats.lastBump, CLI_FIRST_LAUNCH_STAT_GROUPS );
	if ( cliFirstLaunch.length ) {
		return Math.min( ...cliFirstLaunch );
	}
	if ( ! installLooksUsed( config ) ) {
		return undefined;
	}
	const birthtime = await configBirthtimeMs();
	if ( birthtime ) {
		return birthtime;
	}
	const bumps = timestampsIn( config.stats.lastBump );
	return bumps.length ? Math.min( ...bumps ) : undefined;
}

/**
 * Records this install's first launch once. Later calls, from the app or the CLI, reuse the
 * stored value. An older install that already has launch stats or other install metadata
 * keeps that earlier time instead of looking new.
 */
export async function getOrCreateFirstLaunchAt(): Promise< number | undefined > {
	const config = await readConfig();
	if ( typeof config.install.firstLaunchAt === 'number' && config.install.firstLaunchAt > 0 ) {
		return config.install.firstLaunchAt;
	}
	const recovered = await recoverFirstLaunchAt( config );
	const usedBefore = installLooksUsed( config );
	if ( recovered === undefined && usedBefore ) {
		return undefined;
	}
	const firstLaunchAt = recovered ?? Date.now();
	return updateConfig( ( { install } ) => ( install.firstLaunchAt ??= firstLaunchAt ) );
}

export async function getActivationTracksProps( event: TracksEventName ): Promise< TracksProps > {
	if ( ! ACTIVATION_EVENTS.has( event ) ) {
		return {};
	}
	const firstLaunchAt = await getOrCreateFirstLaunchAt();
	if ( firstLaunchAt === undefined ) {
		return {};
	}
	const bucket = daysSinceFirstLaunchBucket( firstLaunchAt );
	return {
		days_since_first_launch_bucket: bucket,
		within_7d_of_first_launch: bucket === '0' || bucket === '1-7',
	};
}
