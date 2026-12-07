import { IpcMainInvokeEvent } from 'electron';
import {
	clearAllCheckpoints as clearAllCheckpointFolders,
	createCheckpoint as createCheckpointViaCli,
	deleteAllCheckpoints as deleteAllCheckpointFolders,
	deleteCheckpoint as deleteCheckpointViaCli,
	getCheckpoints as getCheckpointsFromCli,
	getCheckpointStorage as measureCheckpointStorage,
	restoreCheckpoint as restoreCheckpointViaCli,
	type Checkpoint,
} from '@studio/common/sites/checkpoints';
import { setSiteCheckpointsEnabled as writeSiteCheckpointsEnabled } from '@studio/common/sites/metadata';
import { executeCliCommand } from 'src/modules/cli/lib/execute-command';

export async function getCheckpoints(
	_event: IpcMainInvokeEvent,
	siteId: string
): Promise< Checkpoint[] > {
	return getCheckpointsFromCli( executeCliCommand, siteId );
}

export async function createCheckpoint(
	_event: IpcMainInvokeEvent,
	siteId: string,
	name?: string
): Promise< Checkpoint > {
	return createCheckpointViaCli( executeCliCommand, siteId, name );
}

export async function restoreCheckpoint(
	_event: IpcMainInvokeEvent,
	siteId: string,
	checkpointId: string
): Promise< void > {
	return restoreCheckpointViaCli( executeCliCommand, siteId, checkpointId );
}

export async function deleteCheckpoint(
	_event: IpcMainInvokeEvent,
	siteId: string,
	checkpointId: string
): Promise< void > {
	return deleteCheckpointViaCli( executeCliCommand, siteId, checkpointId );
}

export async function deleteAllCheckpoints(
	_event: IpcMainInvokeEvent,
	siteId: string
): Promise< void > {
	return deleteAllCheckpointFolders( siteId );
}

export async function getCheckpointStorage(): Promise< number > {
	return measureCheckpointStorage();
}

export async function clearAllCheckpoints(): Promise< void > {
	return clearAllCheckpointFolders();
}

export async function setSiteCheckpointsEnabled(
	_event: IpcMainInvokeEvent,
	siteId: string,
	enabled: boolean | null
): Promise< void > {
	return writeSiteCheckpointsEnabled( siteId, enabled );
}
