import * as Sentry from '@sentry/electron/main';
import { CliCommandError } from '@studio/common/lib/cli-process';
import { isReprintPullEnabled } from '@studio/common/lib/sync/reprint-pull';
import { readSitePath } from '@studio/common/sites/site-path';
import { vi } from 'vitest';
import { pullSite } from 'src/modules/sync/lib/ipc-handlers';
import type { IpcMainInvokeEvent } from 'electron';

const { pull } = vi.hoisted( () => ( { pull: vi.fn() } ) );

vi.mock( '@sentry/electron/main', () => ( { captureException: vi.fn() } ) );
vi.mock( '@studio/common/lib/sync/reprint-pull', () => ( { isReprintPullEnabled: vi.fn() } ) );
vi.mock( '@studio/common/sites/site-path', () => ( { readSitePath: vi.fn() } ) );
vi.mock( '@studio/common/sites/sync', () => ( {
	createSyncRunner: () => ( { pull, push: vi.fn(), cancel: vi.fn() } ),
} ) );
vi.mock( 'src/modules/cli/lib/execute-command', () => ( { executeCliCommand: vi.fn() } ) );

const event = {} as IpcMainInvokeEvent;

describe( 'sync failure reporting', () => {
	beforeEach( () => {
		vi.mocked( readSitePath ).mockResolvedValue( '/sites/test' );
	} );

	it( 'reports a failed sync and rethrows it', async () => {
		vi.mocked( isReprintPullEnabled ).mockReturnValue( true );
		const error = new CliCommandError( {
			lastErrorMessage: 'Failed to pull site: preflight_failed',
			cliCommandResult: undefined,
			exitCode: 1,
			signal: null,
		} );
		pull.mockRejectedValue( error );

		await expect( pullSite( event, 'wpcom', 'site-id', 123 ) ).rejects.toBe( error );

		expect( Sentry.captureException ).toHaveBeenCalledWith( error, {
			tags: {
				provider: 'cli',
				sync_direction: 'pull',
				sync_provider: 'wpcom',
				pull_engine: 'reprint',
			},
		} );
	} );

	it( 'does not report a cancelled sync', async () => {
		pull.mockResolvedValue( { cancelled: true } );

		await expect( pullSite( event, 'wpcom', 'site-id', 123 ) ).resolves.toEqual( {
			cancelled: true,
		} );
		expect( Sentry.captureException ).not.toHaveBeenCalled();
	} );
} );
