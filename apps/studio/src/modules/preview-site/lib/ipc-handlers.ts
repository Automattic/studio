import { IpcMainInvokeEvent } from 'electron';
import {
	deleteAllPreviewSites,
	fetchSnapshots as fetchSnapshotsFromCli,
	getPreviewStatus as getPreviewStatusFromCli,
	deletePreviewSite as deletePreviewSiteViaCli,
	renamePreviewSite as renamePreviewSiteViaCli,
} from '@studio/common/sites/snapshots';
import { executeCliCommand } from 'src/modules/cli/lib/execute-command';
import { syncRunner } from 'src/modules/sync/lib/ipc-handlers';
import type { Snapshot } from '@studio/common/types/snapshot';
import type { SyncResult } from '@studio/common/sites/sync';

export async function fetchSnapshots(): Promise< Snapshot[] > {
	return fetchSnapshotsFromCli( executeCliCommand );
}

// Resolves with the preview's URL once it's published. Progress reaches the UI
// as sync activity.
export async function publishPreviewSite(
	_event: IpcMainInvokeEvent,
	siteId: string,
	siteFolder: string,
	hostname?: string,
	name?: string,
	liveSite?: string
): Promise< { url: string } | SyncResult > {
	return syncRunner.preview( siteId, siteFolder, hostname, name, liveSite );
}

export async function deletePreviewSite( _event: IpcMainInvokeEvent, hostname: string ) {
	return deletePreviewSiteViaCli( executeCliCommand, hostname );
}

export async function renamePreviewSite(
	_event: IpcMainInvokeEvent,
	hostname: string,
	name: string
) {
	return renamePreviewSiteViaCli( executeCliCommand, hostname, name );
}

export async function getPreviewStatus( _event: IpcMainInvokeEvent, hostname: string ) {
	return getPreviewStatusFromCli( executeCliCommand, hostname );
}

export async function deleteAllSnapshots() {
	return deleteAllPreviewSites( executeCliCommand );
}
