import { IpcMainInvokeEvent } from 'electron';
import {
	createCheckpoint as createCheckpointViaCli,
	deleteAllCheckpoints as deleteAllCheckpointsViaCli,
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
	return deleteAllCheckpointsViaCli( executeCliCommand, siteId );
}

export async function getCheckpointStorage(
	_event: IpcMainInvokeEvent,
	siteId: string
): Promise< number > {
	return measureCheckpointStorage( siteId );
}

export async function setSiteCheckpointsEnabled(
	_event: IpcMainInvokeEvent,
	siteId: string,
	enabled: boolean
): Promise< void > {
	await writeSiteCheckpointsEnabled( siteId, enabled );
}
