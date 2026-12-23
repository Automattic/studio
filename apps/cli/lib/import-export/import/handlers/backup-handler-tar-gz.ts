import fs from 'fs';
import { ImportEvents } from '@studio/common/lib/import-export-events';
import * as tar from 'tar';
import { ImportExportEventEmitter } from '../../events';
import { BackupArchiveInfo } from '../types';
import { BackupHandler, isFileAllowed } from './backup-handler-factory';

export class BackupHandlerTarGz extends ImportExportEventEmitter implements BackupHandler {
	async listFiles( backup: BackupArchiveInfo ): Promise< string[] > {
		const filesSet = new Set< string >();
		await tar.t( {
			file: backup.path,
			onEntry: ( entry ) => {
				if ( isFileAllowed( entry.path ) ) {
					let path = entry.path;
					if ( entry.path.startsWith( '/' ) ) {
						path = path.slice( 1 );
					}
					filesSet.add( path );
				}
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

		const emitProgress = ( bytes: number ) => {
			processedSize += bytes;
			this.emit( ImportEvents.BACKUP_EXTRACT_PROGRESS, {
				progress: processedSize / totalSize,
				processedFiles,
				totalFiles,
				currentFile,
				extractedBytes: processedSize,
				totalBytes: totalSize,
			} );
		};
		async function* readArchive() {
			for await ( const chunk of fs.createReadStream( file.path ) ) {
				emitProgress( chunk.length );
				yield chunk;
			}
		}

		this.emit( ImportEvents.BACKUP_EXTRACT_START );
		try {
			await tar.extract( {
				input: readArchive(),
				cwd: extractionDirectory,
				filter: ( entryPath ) => isFileAllowed( entryPath ),
				onwarn: ( _code, message ) => {
					this.emit( ImportEvents.BACKUP_EXTRACT_WARNING, message );
				},
				onEntry: ( entry ) => {
					if ( isFileAllowed( entry.path ) ) {
						currentFile = entry.path;
						processedFiles++;
						this.emit( ImportEvents.BACKUP_EXTRACT_FILE_START, {
							currentFile,
							processedFiles,
							totalFiles,
						} );
					}
				},
			} );
		} catch ( error ) {
			this.emit( ImportEvents.BACKUP_EXTRACT_ERROR, error );
			throw error;
		}
		this.emit( ImportEvents.BACKUP_EXTRACT_COMPLETE );
	}
}
