import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { sendBumpStat } from '@studio/common/lib/bump-stat-request';
import {
	__bumpAggregatedUniqueStat,
	__bumpStat,
	AggregateInterval,
} from '@studio/common/lib/bump-stat';
import { StatsGroup, StatsMetric } from 'cli/lib/types/bump-stats';
import { getCliInstallKind } from 'cli/lib/update-notifier';

export function bumpStat( group: StatsGroup, stat: StatsMetric, bumpInDev = false ) {
	return __bumpStat( group, stat, bumpInDev );
}

export async function recordLaunchStats() {
	const platform = getPlatformMetric();
	const groups = getInstallTypeLaunchStatGroups();
	const pending: [ string, string ][] = [];
	const enqueue = ( group: string, stat: string ) => {
		pending.push( [ group, stat ] );
	};
	__bumpStat( groups.totalLaunches, platform, false, enqueue );

	const uniqueStats: [ StatsGroup, StatsMetric, AggregateInterval ][] = [
		[ groups.firstLaunch, platform, 'forever' ],
		// Keep the legacy weekly metric alongside the install-specific one.
		[ StatsGroup.STUDIO_CLI_USAGE_UNIQUE, StatsMetric.SUCCESS, 'weekly' ],
		[ groups.weeklyUnique, platform, 'weekly' ],
		[ groups.monthlyUnique, platform, 'monthly' ],
	];
	for ( const [ group, stat, interval ] of uniqueStats ) {
		await __bumpAggregatedUniqueStat( group, stat, interval, false, enqueue ).catch( () =>
			console.error( 'Failed to bump stat:', group )
		);
	}

	if ( pending.length === 0 ) {
		return;
	}

	// Pass the entire batch at spawn time: no IPC writes to flush and no inherited stdio.
	const sender = fileURLToPath( new URL( './bump-stat-sender.mjs', import.meta.url ) );
	const child = spawn( process.execPath, [ sender, JSON.stringify( pending ) ], {
		detached: true,
		stdio: 'ignore',
		windowsHide: true,
	} );
	child.once( 'error', () => {
		// If the OS refuses to spawn the sender, prefer waiting over dropping the bumps.
		for ( const [ group, stat ] of pending ) {
			sendBumpStat( group, stat );
		}
	} );
	child.unref();
}

export function getPlatformMetric(): StatsMetric {
	switch ( process.platform ) {
		case 'darwin':
			return StatsMetric.DARWIN;
		case 'linux':
			return StatsMetric.LINUX;
		case 'win32':
			return StatsMetric.WINDOWS;
		default:
			return StatsMetric.UNKNOWN_PLATFORM;
	}
}

type InstallTypeLaunchStatGroups = {
	weeklyUnique: StatsGroup;
	monthlyUnique: StatsGroup;
	firstLaunch: StatsGroup;
	totalLaunches: StatsGroup;
};

export function getInstallTypeLaunchStatGroups(): InstallTypeLaunchStatGroups {
	const installKind = getCliInstallKind();

	if ( installKind === 'npm' ) {
		return {
			weeklyUnique: StatsGroup.STUDIO_CLI_WEEKLY_UNIQUE_NPM,
			monthlyUnique: StatsGroup.STUDIO_CLI_MONTHLY_UNIQUE_NPM,
			firstLaunch: StatsGroup.STUDIO_CLI_FIRST_LAUNCH_NPM,
			totalLaunches: StatsGroup.STUDIO_CLI_TOTAL_LAUNCHES_NPM,
		};
	}

	if ( installKind === 'standalone' ) {
		return {
			weeklyUnique: StatsGroup.STUDIO_CLI_WEEKLY_UNIQUE_STANDALONE,
			monthlyUnique: StatsGroup.STUDIO_CLI_MONTHLY_UNIQUE_STANDALONE,
			firstLaunch: StatsGroup.STUDIO_CLI_FIRST_LAUNCH_STANDALONE,
			totalLaunches: StatsGroup.STUDIO_CLI_TOTAL_LAUNCHES_STANDALONE,
		};
	}

	// Desktop-embedded CLI (and dev builds) bucket under the "app" groups.
	return {
		weeklyUnique: StatsGroup.STUDIO_CLI_WEEKLY_UNIQUE_APP,
		monthlyUnique: StatsGroup.STUDIO_CLI_MONTHLY_UNIQUE_APP,
		firstLaunch: StatsGroup.STUDIO_CLI_FIRST_LAUNCH_APP,
		totalLaunches: StatsGroup.STUDIO_CLI_TOTAL_LAUNCHES_APP,
	};
}
