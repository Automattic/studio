import fs from 'fs';
import zlib from 'zlib';
import { isGzipFile } from '@studio/common/lib/archive-format';
import { ImportEvents } from '@studio/common/lib/import-export-events';
import * as tar from 'tar';
import { ImportExportEventEmitter } from '../../events';
import { BackupArchiveInfo } from '../types';
import { BackupHandler, isFileAllowed } from './backup-handler-factory';

// Some tools write entries with a leading slash. tar.extract removes it too.
function getRelativeEntryPath( entryPath: string ): string {
	return entryPath.replace( /^\/+/, '' );
}

function isAllowedTarEntry( entry: fs.Stats | tar.ReadEntry ): boolean {
	return (
		entry instanceof tar.ReadEntry &&
		( entry.type === 'File' ||
			entry.type === 'OldFile' ||
			entry.type === 'ContiguousFile' ||
			entry.type === 'Directory' ) &&
		isFileAllowed( getRelativeEntryPath( entry.path ) )
	);
}

export class BackupHandlerTarGz extends ImportExportEventEmitter implements BackupHandler {
	async listFiles( backup: BackupArchiveInfo ): Promise< string[] > {
		const filesSet = new Set< string >();
		await tar.t( {
			file: backup.path,
			filter: ( _path, entry ) => isAllowedTarEntry( entry ),
			onReadEntry: ( entry ) => {
				filesSet.add( getRelativeEntryPath( entry.path ) );
			},
		} );
		return Array.from( filesSet );
	}

	async extractFiles( file: BackupArchiveInfo, extractionDirectory: string ): Promise< void > {
		let totalSize: number;
		let processedSize = 0;
		let processedFiles = 0;
		let currentFile = '';

		try {
			totalSize = fs.statSync( file.path ).size;
		} catch ( error ) {
			this.emit( ImportEvents.BACKUP_EXTRACT_ERROR, error );
			throw error;
		}

		const fileList = await this.listFiles( file );
		const totalFiles = fileList.length;

		return new Promise< void >( ( resolve, reject ) => {
			this.emit( ImportEvents.BACKUP_EXTRACT_START );
			const readStream = fs
				.createReadStream( file.path )
				.on( 'data', ( chunk ) => {
					processedSize += chunk.length;
					this.emit( ImportEvents.BACKUP_EXTRACT_PROGRESS, {
						progress: processedSize / totalSize,
						processedFiles,
						totalFiles,
						currentFile,
						extractedBytes: processedSize,
						totalBytes: totalSize,
					} );
				} )
				.on( 'error', ( error ) => {
					this.emit( ImportEvents.BACKUP_EXTRACT_ERROR, error );
					reject( error );
				} );

			const onGunzipError = ( error: Error ) => {
				this.emit( ImportEvents.BACKUP_EXTRACT_ERROR, error );
				reject( error );
			};

			const tarStream = isGzipFile( file.path )
				? readStream.pipe( zlib.createGunzip().on( 'error', onGunzipError ) )
				: readStream;

			tarStream
				.pipe(
					tar.extract( {
						cwd: extractionDirectory,
						filter: ( _path, entry ) => isAllowedTarEntry( entry ),
						onwarn: ( _code, message ) => {
							this.emit( ImportEvents.BACKUP_EXTRACT_WARNING, message );
						},
						onReadEntry: ( entry ) => {
							currentFile = getRelativeEntryPath( entry.path );
							processedFiles++;
							this.emit( ImportEvents.BACKUP_EXTRACT_FILE_START, {
								currentFile,
								processedFiles,
								totalFiles,
							} );
						},
					} )
				)
				.on( 'finish', () => {
					this.emit( ImportEvents.BACKUP_EXTRACT_COMPLETE );
					resolve();
				} );
		} );
	}
}
